import hashlib
import threading

import pytest
from aiohttp import web

from simplijutsu_comfy.catalog import ModelFile
from simplijutsu_comfy.installer import Installer
from simplijutsu_comfy.routes import Deps, add_routes

DATA = bytes(range(256)) * 8
H = {'X-SimpliJutsu': '1'}
SHA = hashlib.sha256(DATA).hexdigest()


class Fake:
    """An in-memory server. It records every request and can cut the stream or ignore Range."""

    def __init__(self, blobs, cut_at=None, ignore_range=False):
        self.blobs = blobs
        self.cut_at = cut_at
        self.ignore_range = ignore_range
        self.calls = []
        self.busy = 0
        self.overlap = False

    def __call__(self, url, start):
        self.calls.append((url, start))
        blob = self.blobs[url]
        if self.ignore_range:
            start = 0
        return self._stream(blob, start), len(blob)

    def _stream(self, blob, start):
        self.busy += 1
        self.overlap = self.overlap or self.busy > 1
        try:
            end = self.cut_at if self.cut_at is not None else len(blob)
            pos = start
            while pos < end:
                yield blob[pos:min(pos + 100, end)]
                pos += 100
            if self.cut_at is not None:
                raise ConnectionResetError('cut')
        finally:
            self.busy -= 1


def _link_dir(link, target):
    import os
    import sys
    if sys.platform == 'win32':
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link)


def mf(name='a.safetensors', folder='vae', url='http://x/a', data=DATA, sha=True, size=True):
    return ModelFile(folder, name, url, len(data) if size else None, hashlib.sha256(data).hexdigest() if sha else None)


def run(installer, files):
    installer.start(files)
    installer.wait(10)
    return installer.state()


def test_install_writes_part_then_renames(roots, model_root):
    fake = Fake({'http://x/a': DATA})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA
    assert not (model_root / 'vae' / 'a.safetensors.part').exists()
    assert state['active'] is False and state['error'] is None and state['done'] == state['count'] == 1


def test_install_resumes_from_part(roots, model_root):
    (model_root / 'vae').mkdir(parents=True)
    (model_root / 'vae' / 'a.safetensors.part').write_bytes(DATA[:1000])
    fake = Fake({'http://x/a': DATA})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert fake.calls == [('http://x/a', 1000)]
    assert state['error'] is None
    assert hashlib.sha256((model_root / 'vae' / 'a.safetensors').read_bytes()).hexdigest() == SHA


def test_server_that_ignores_range_starts_over(roots, model_root):
    (model_root / 'vae').mkdir(parents=True)
    (model_root / 'vae' / 'a.safetensors.part').write_bytes(b'junk' * 100)

    class Full(Fake):
        def __call__(self, url, start):
            stream, total = super().__call__(url, start)

            class S:
                status = 200

                def __iter__(s):
                    return iter(stream)
            return S(), total

    fake = Full({'http://x/a': DATA}, ignore_range=True)
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert state['error'] is None
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA


def test_cut_download_leaves_no_real_file(roots, model_root):
    fake = Fake({'http://x/a': DATA}, cut_at=1000)
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert state['error']['code'] == 'network'
    assert not (model_root / 'vae' / 'a.safetensors').exists()
    assert (model_root / 'vae' / 'a.safetensors.part').stat().st_size == 1000
    # The next install carries on from the cut.
    fake2 = Fake({'http://x/a': DATA})
    state = run(Installer(roots, {'vae'}, fetch=fake2), [mf()])
    assert fake2.calls == [('http://x/a', 1000)] and state['error'] is None
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA


def test_present_file_is_never_replaced(roots, model_root):
    (model_root / 'vae').mkdir(parents=True)
    (model_root / 'vae' / 'a.safetensors').write_bytes(b'mine')
    fake = Fake({'http://x/a': DATA})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == b'mine'
    assert fake.calls == [] and state['error'] is None


def test_present_in_a_later_model_dir_counts(tmp_path, roots):
    from simplijutsu_comfy.paths import Roots
    first, second = tmp_path / 'm1', tmp_path / 'm2'
    second.mkdir()
    (second / 'a.safetensors').write_bytes(b'other place')
    r = Roots(roots.input_dir, roots.output_dir, lambda folder: [str(first), str(second)])
    fake = Fake({'http://x/a': DATA})
    run(Installer(r, {'vae'}, fetch=fake), [mf()])
    assert fake.calls == [] and not first.exists()


def test_checksum_mismatch_removes_part(roots, model_root):
    bad = bytes(len(DATA))
    fake = Fake({'http://x/a': bad})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert state['error']['code'] == 'checksum_mismatch'
    assert not (model_root / 'vae' / 'a.safetensors').exists()
    assert not (model_root / 'vae' / 'a.safetensors.part').exists()


def test_size_mismatch(roots, model_root):
    fake = Fake({'http://x/a': DATA + b'extra'})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert state['error']['code'] == 'size_mismatch'
    assert not (model_root / 'vae' / 'a.safetensors').exists()


def test_one_at_a_time(roots, model_root):
    other = DATA[::-1]
    fake = Fake({'http://x/a': DATA, 'http://x/b': other})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf(), mf('b.safetensors', url='http://x/b', data=other)])
    assert [c[0] for c in fake.calls] == ['http://x/a', 'http://x/b']
    assert fake.overlap is False and state['done'] == state['count'] == 2


def test_refuses_unnamed_folder(roots, model_root):
    fake = Fake({'http://x/a': DATA})
    run(Installer(roots, {'vae'}, fetch=fake), [mf(folder='custom_nodes')])
    assert fake.calls == []
    assert not (model_root / 'custom_nodes').exists()


def test_file_without_url_is_skipped(roots):
    fake = Fake({})
    state = run(Installer(roots, {'vae'}, fetch=fake), [ModelFile('vae', 'a.safetensors', None, None, None)])
    assert fake.calls == [] and state['count'] == 0


def test_cancel_keeps_the_part(roots, model_root):
    import threading
    gate = threading.Event()

    def slow(url, start):
        def gen():
            yield DATA[:100]
            gate.wait(5)
            yield DATA[100:200]
            yield DATA[200:]
        return gen(), len(DATA)

    inst = Installer(roots, {'vae'}, fetch=slow)
    inst.start([mf()])
    while inst.state()['received'] < 100:
        pass
    inst.cancel()
    gate.set()
    inst.wait(10)
    s = inst.state()
    assert s['active'] is False and s['error'] is None and s['done'] == 0 and s['count'] == 1
    assert not (model_root / 'vae' / 'a.safetensors').exists()
    assert (model_root / 'vae' / 'a.safetensors.part').exists()


def test_a_link_at_the_name_is_refused(roots, model_root, tmp_path):
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    (model_root / 'vae').mkdir(parents=True)
    _link_dir(model_root / 'vae' / 'a.safetensors', outside)
    fake = Fake({'http://x/a': DATA})
    state = run(Installer(roots, {'vae'}, fetch=fake), [mf()])
    assert fake.calls == [] and state['error']['code'] == 'disk'
    assert list(outside.iterdir()) == []


@pytest.fixture
async def client(aiohttp_client, repo, roots, tmp_path):
    from simplijutsu_comfy.catalog import files_of, load_pack
    pack = load_pack(repo)
    files = files_of(next(p for p in pack['presets'] if p['id'] == 'simplijutsu-people')['video'])
    blobs = {f.url: b'x' for f in files if f.url}
    # The fake serves tiny bodies, so the pack's size and hash would never match: strip them for this route test.
    import simplijutsu_comfy.catalog as cat
    real = cat.preset_files
    cat.preset_files = lambda p, i: [ModelFile(f.folder, f.filename, f.url, None, None) for f in real(p, i) or []] or None
    try:
        inst = Installer(roots, cat.allowed_folders(pack), fetch=Fake(blobs))
        table = web.RouteTableDef()
        add_routes(table, Deps(repo=repo, roots=roots, web_dir=tmp_path, installer=inst))
        app = web.Application()
        app.add_routes(table)
        yield await aiohttp_client(app)
    finally:
        cat.preset_files = real


async def test_install_route_runs_to_done(client):
    import asyncio
    res = await client.post('/simplijutsu/api/models/simplijutsu-people/install', headers=H)
    assert res.status == 200
    for _ in range(200):
        body = await (await client.get('/simplijutsu/api/install')).json()
        if not body['active']:
            break
        await asyncio.sleep(0.02)
    assert body['active'] is False and body['error'] is None
    assert body['done'] == body['count'] and body['count'] > 0
    ready = await (await client.get('/simplijutsu/api/models/simplijutsu-people')).json()
    assert ready['ready'] is True


async def test_install_route_unknown_preset_and_cancel(client):
    assert (await client.post('/simplijutsu/api/models/nope/install', headers=H)).status == 404
    res = await client.post('/simplijutsu/api/install/cancel', headers=H)
    assert res.status == 200 and (await res.json())['active'] is False


async def test_state_changing_routes_need_the_header(client):
    for path in ('/simplijutsu/api/models/simplijutsu-people/install', '/simplijutsu/api/install/cancel'):
        assert (await client.post(path)).status == 403
        assert (await client.post(path, headers={'X-SimpliJutsu': '0'})).status == 403
    body = await (await client.get('/simplijutsu/api/install')).json()
    assert body['active'] is False and body['count'] == 0


def test_start_while_running_appends(roots, model_root):
    import threading
    gate = threading.Event()
    other = DATA[::-1]
    blobs = {'http://x/a': DATA, 'http://x/b': other}

    def fetch(url, start):
        def gen():
            if url.endswith('a'):
                gate.wait(5)
            yield blobs[url]
        return gen(), len(blobs[url])

    inst = Installer(roots, {'vae'}, fetch=fetch)
    inst.start([mf()])
    inst.start([mf('b.safetensors', url='http://x/b', data=other)])
    gate.set()
    inst.wait(10)
    s = inst.state()
    assert s['done'] == s['count'] == 2 and s['error'] is None
    assert (model_root / 'vae' / 'b.safetensors').read_bytes() == other


def test_start_right_after_cancel_installs_the_new_file(roots, model_root):
    import threading
    blocked, gate = threading.Event(), threading.Event()
    other = DATA[::-1]

    def fetch(url, start):
        def gen():
            if url.endswith('a'):
                yield DATA[:100]
                blocked.set()
                assert gate.wait(5)
                yield DATA[100:]
            else:
                yield other
        return gen(), len(DATA)

    inst = Installer(roots, {'vae'}, fetch=fetch)
    inst.start([mf()])
    assert blocked.wait(5)  # the worker is inside the download, so the cancel cannot land earlier
    inst.cancel()
    inst.start([mf(), mf('b.safetensors', url='http://x/b', data=other)])
    gate.set()
    inst.wait(10)
    assert (model_root / 'vae' / 'b.safetensors').read_bytes() == other
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA
    st = inst.state()
    assert st['active'] is False and st['error'] is None and st['done'] == st['count']


def test_start_after_the_stop_block_starts_a_fresh_worker(roots, model_root):
    import threading
    other = DATA[::-1]
    blobs = {'http://x/a': DATA, 'http://x/b': other}
    in_gen, go, paused, proceed = (threading.Event() for _ in range(4))
    armed = threading.Event()

    def fetch(url, start):
        def gen():
            if url.endswith('a') and not go.is_set():
                in_gen.set()
                assert go.wait(5)
            data = blobs[url][start:]
            for i in range(0, len(data), 100):
                yield data[i:i + 100]
        return gen(), len(blobs[url])

    class PausingLock:
        # Pauses the worker right after the locked block that decides the stop.
        def __init__(self):
            self._l = threading.Lock()

        def __enter__(self):
            self._l.acquire()
            return self

        def __exit__(self, *a):
            self._l.release()
            if armed.is_set() and threading.current_thread().name == 'simplijutsu-install':
                armed.clear()
                paused.set()
                assert proceed.wait(5)

    class Window(Installer):
        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self._lock = PausingLock()

        def _install(self, f):
            result = super()._install(f)
            if not result:
                armed.set()
            return result

    files = [mf(), mf('b.safetensors', url='http://x/b', data=other)]
    inst = Window(roots, {'vae'}, fetch=fetch)
    inst.start(files[:1])
    assert in_gen.wait(5)
    inst.cancel()
    go.set()
    assert paused.wait(5)
    assert inst.state()['active'] is False  # the stop was applied in the same block that decided it
    inst.start(files)
    proceed.set()
    inst.wait(10)
    st = inst.state()
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA
    assert (model_root / 'vae' / 'b.safetensors').read_bytes() == other
    assert st['active'] is False and st['error'] is None and st['done'] == st['count'] == 2


def test_unexpected_exception_is_reported_as_network(roots):
    import http.client

    def fetch(url, start):
        raise http.client.BadStatusLine('junk')

    s = run(Installer(roots, {'vae'}, fetch=fetch), [mf()])
    assert s['error']['code'] == 'network' and s['active'] is False


def test_exception_outside_the_known_ones_still_sets_an_error(roots):
    def fetch(url, start):
        raise RuntimeError('boom')

    s = run(Installer(roots, {'vae'}, fetch=fetch), [mf()])
    assert s['error']['code'] == 'network' and 'boom' in s['error']['message']


def test_start_between_the_stop_and_the_worker_check_loses_nothing(roots, model_root):
    import threading
    other = DATA[::-1]
    blobs = {'http://x/a': DATA, 'http://x/b': other}
    in_gen, go, stopped, proceed = (threading.Event() for _ in range(4))

    def fetch(url, start):
        def gen():
            if url.endswith('a') and not go.is_set():
                in_gen.set()
                assert go.wait(5)
            data = blobs[url][start:]
            for i in range(0, len(data), 100):
                yield data[i:i + 100]
        return gen(), len(blobs[url])

    class Window(Installer):
        # Holds the worker between "_install saw the cancel" and its next locked check.
        def _install(self, f):
            result = super()._install(f)
            if not result:
                stopped.set()
                assert proceed.wait(5)
            return result

    files = [mf(), mf('b.safetensors', url='http://x/b', data=other)]
    inst = Window(roots, {'vae'}, fetch=fetch)
    inst.start(files[:1])
    assert in_gen.wait(5)
    inst.cancel()
    go.set()
    assert stopped.wait(5)
    inst.start(files)  # the page posts the whole preset again
    proceed.set()
    inst.wait(10)
    st = inst.state()
    assert (model_root / 'vae' / 'a.safetensors').read_bytes() == DATA
    assert (model_root / 'vae' / 'b.safetensors').read_bytes() == other
    # start() leaves the file in flight to the worker, which puts it back at the front after the stop: each file
    # is counted once and done once.
    assert st['active'] is False and st['error'] is None and st['done'] == st['count'] == 2


def test_a_thread_that_fails_to_start_leaves_the_installer_idle(roots, monkeypatch):
    def boom(self):
        raise RuntimeError('cannot start new thread')

    monkeypatch.setattr(threading.Thread, 'start', boom)
    inst = Installer(roots, {'vae'}, fetch=Fake({'http://x/a': DATA}))
    with pytest.raises(RuntimeError):
        inst.start([mf()])
    assert inst.state()['active'] is False
