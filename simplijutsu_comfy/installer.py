"""Downloads a preset's missing model files, one at a time, in a worker thread.

Each file goes to "<name>.part" beside its final place and is renamed only after its size and sha256 (when the pack
gives them) match. A cut download leaves the ".part" so the next install resumes from it. A file already present
under its name, in any of the folder's paths, is skipped and never touched, whatever its size.
Standard library only; the HTTP call is injectable so tests never touch a network.
"""
from __future__ import annotations

import hashlib
import http.client
import logging
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable, Iterable, Optional

from .catalog import ModelFile
from .paths import Refused, Roots, model_target

CHUNK = 1024 * 1024
_NETWORK_ERRORS = (urllib.error.URLError, ConnectionError, TimeoutError, http.client.HTTPException, ValueError)
log = logging.getLogger('simplijutsu.installer')


class _Fail(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def urllib_fetch(url: str, start_byte: int):
    """Open url, asking from start_byte when resuming. Returns (stream, total size or None).

    urllib follows redirects (HuggingFace sends the file from a CDN), and the Range header is re-sent on the final
    request. A server that ignores it answers 200 and the installer sees that on stream.status.
    """
    headers = {'User-Agent': 'SimpliJutsu'}
    if start_byte:
        headers['Range'] = f'bytes={start_byte}-'
    resp = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60)
    length = resp.headers.get('Content-Length')
    total = None
    if resp.status == 206:
        span = (resp.headers.get('Content-Range') or '').rsplit('/', 1)[-1]
        if span.isdigit():
            total = int(span)
        elif length and length.isdigit():
            total = start_byte + int(length)
    elif length and length.isdigit():
        total = int(length)
    return resp, total


def _chunks(stream) -> Iterable[bytes]:
    if hasattr(stream, 'read'):
        while True:
            block = stream.read(CHUNK)
            if not block:
                return
            yield block
    else:
        yield from stream


class Installer:
    def __init__(self, roots: Roots, allowed_folders: set, fetch: Callable = urllib_fetch):
        self._roots = roots
        self._allowed = set(allowed_folders)
        self._fetch = fetch
        self._lock = threading.Lock()
        self._queue: list = []
        self._thread: Optional[threading.Thread] = None
        self._running = False  # changed only under the lock, so start() never races the worker's exit
        self._cancel = threading.Event()
        self._file = None
        self._received = 0
        self._total = None
        self._done = 0
        self._count = 0
        self._error = None

    # The routes only call these three, so the event loop never waits on the worker.
    def start(self, files: list) -> None:
        with self._lock:
            idle = not self._running
            cleared_cancel = False
            if idle:
                self._queue, self._done, self._count, self._error = [], 0, 0, None
                self._cancel.clear()
            elif self._cancel.is_set():
                # An Install click during a pending cancel wins: the worker carries on with the new files. The
                # file in flight is queued again too: if it stopped it resumes from its .part, and if it finished
                # the worker's present check counts it done, so done still reaches count.
                self._cancel.clear()
                cleared_cancel = True
            queued = {(f.folder, f.filename) for f in self._queue}
            if self._file and not cleared_cancel:
                queued.add((self._file['folder'], self._file['filename']))
            for f in files:
                key = (f.folder, f.filename)
                if f.url and key not in queued and f.folder in self._allowed and not self._present(f):
                    self._queue.append(f)
                    queued.add(key)
                    self._count += 1
            if idle and self._queue:
                self._running = True
                try:
                    self._thread = threading.Thread(target=self._work, name='simplijutsu-install', daemon=True)
                    self._thread.start()
                except BaseException:
                    self._running, self._queue = False, []  # a thread that never started must not leave active true
                    raise

    def state(self) -> dict:
        with self._lock:
            return {'active': self._running, 'file': dict(self._file) if self._file else None, 'received': self._received,
                    'total': self._total, 'done': self._done, 'count': self._count,
                    'error': dict(self._error) if self._error else None}

    def cancel(self) -> None:
        self._cancel.set()

    def wait(self, timeout: Optional[float] = None) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _present(self, f: ModelFile) -> bool:
        try:
            return any((Path(d) / f.filename).is_file() for d in self._roots.model_dirs(f.folder))
        except (Refused, OSError):
            return False

    def _work(self) -> None:
        try:
            while True:
                with self._lock:
                    if self._cancel.is_set() or not self._queue:
                        # Deciding to stop and clearing the flag happen in this one locked block.
                        self._running, self._queue, self._file = False, [], None
                        return
                    f = self._queue.pop(0)
                    self._file = {'folder': f.folder, 'filename': f.filename}
                    self._received, self._total = 0, f.bytes
                finished = True
                if not self._present(f):
                    finished = self._install(f)
                with self._lock:
                    if finished:
                        self._done += 1
                    elif self._cancel.is_set():
                        # The stop is decided and applied in this one block, so no start() can slip in between.
                        self._running, self._queue, self._file = False, [], None
                        return
                    else:
                        # A start() cleared the cancel after the stop was seen: the file goes back to the front
                        # and resumes from its .part, so it is not lost and done reaches count.
                        self._queue.insert(0, f)
        except _Fail as e:
            self._fail(e.code, e.message)
        except Exception as e:  # a failure must never leave the state looking idle
            log.exception('install worker failed')
            self._fail('network', f'the download failed: {e}')

    def _fail(self, code: str, message: str) -> None:
        with self._lock:
            self._error = {'code': code, 'message': message}
            self._running, self._queue, self._file = False, [], None

    def _install(self, f: ModelFile) -> bool:
        """True when the file is finished, False when a cancel stopped it."""
        try:
            target = model_target(f.folder, f.filename, self._roots, self._allowed)
        except Refused as e:
            raise _Fail('disk', str(e))
        part = target.with_name(target.name + '.part')
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            if part.is_symlink() or (part.exists() and not part.is_file()):
                raise _Fail('disk', f'the partial file for {f.filename} is a link')
            have = part.stat().st_size if part.exists() else 0
            if f.bytes is not None and have > f.bytes:
                part.unlink()  # longer than the real file, so it cannot be a prefix of it
                have = 0
            digest = hashlib.sha256()
            if have:
                with open(part, 'rb') as fh:
                    for block in iter(lambda: fh.read(CHUNK), b''):
                        digest.update(block)
            if f.bytes is None or have < f.bytes:
                have, digest, stopped = self._download(f, part, have, digest)
                if stopped:
                    return False
            self._finish(f, target, part, have, digest)
            return True
        except OSError as e:
            raise _Fail('disk', f'cannot write {f.filename}: {e}')

    def _download(self, f: ModelFile, part: Path, have: int, digest):
        try:
            stream, total = self._fetch(f.url, have)
        except urllib.error.HTTPError as e:
            if e.code == 416 and have:
                return have, digest, False  # the .part already holds the whole file; verification decides
            raise _Fail('network', f'the server refused {f.filename}: HTTP {e.code}')
        except _NETWORK_ERRORS as e:
            raise _Fail('network', f'cannot reach the download for {f.filename}: {e}')
        if have and getattr(stream, 'status', 206) == 200:
            # The server ignored Range and sends the whole file: start over from byte 0.
            have, digest = 0, hashlib.sha256()
        with self._lock:
            self._total = f.bytes if f.bytes is not None else total
            self._received = have
        try:
            with open(part, 'ab' if have else 'wb') as out:
                chunks = iter(_chunks(stream))
                while True:
                    try:
                        block = next(chunks)
                    except StopIteration:
                        break
                    except Exception as e:
                        raise _Fail('network', f'the download of {f.filename} was cut: {e}')
                    out.write(block)
                    digest.update(block)
                    have += len(block)
                    with self._lock:
                        self._received = have
                    if self._cancel.is_set():
                        return have, digest, True
        finally:
            close = getattr(stream, 'close', None)
            if close:
                close()
        return have, digest, False

    def _finish(self, f: ModelFile, target: Path, part: Path, have: int, digest) -> None:
        if f.bytes is not None and have != f.bytes:
            if have > f.bytes:
                part.unlink()
            # A short file stays: it is a valid prefix and the next install resumes from it.
            raise _Fail('size_mismatch', f'{f.filename} is {have} bytes, expected {f.bytes}')
        if f.sha256 and digest.hexdigest() != f.sha256.lower():
            part.unlink()  # a resume would only repeat the bad bytes
            raise _Fail('checksum_mismatch', f'{f.filename} does not match its checksum')
        if target.exists():
            part.unlink()  # a file appeared under the name meanwhile: it is never replaced
            return
        os.replace(part, target)
