"""The page and the small same-origin JSON API. Handlers only translate HTTP; the logic lives in the modules they call."""
from __future__ import annotations

import asyncio
import errno
import functools
import json
import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import av
from aiohttp import web

from . import catalog, clips, run_media, takes, uploads
from .installer import Installer
from .paths import Refused, Roots, handle_of, resolve_handle, safe_file_name


GUARD_HEADER = 'X-SimpliJutsu'

class _TooLarge(web.HTTPClientError):
    # aiohttp's own 413 wants the sizes as arguments and writes its own text; ours carries the JSON body.
    status_code = 413


_STATUS = {400: web.HTTPBadRequest, 403: web.HTTPForbidden, 404: web.HTTPNotFound, 413: _TooLarge,
           500: web.HTTPInternalServerError}


def refuse(status: int, code: str, message: str) -> web.HTTPException:
    """Every error of our routes is JSON {code, message}, so the page reads one shape. Use as `raise refuse(...)`.
    Codes: bad_request (malformed body or numbers), refused (a handle or path), bad_clip (unreadable media),
    not_found, forbidden (the header guard), too_large (an upload past its cap),
    write_failed (the disk refused a write)."""
    return _STATUS[status](text=json.dumps({'code': code, 'message': message}), content_type='application/json')


def require_page_header(handler):
    """Every state-changing route wears this. A browser page on another origin cannot add a custom header without
    a CORS preflight that ComfyUI does not grant, so a request without it is refused before anything starts."""
    @functools.wraps(handler)
    async def guarded(request):
        if request.headers.get(GUARD_HEADER) != '1':
            raise refuse(403, 'forbidden', f'missing {GUARD_HEADER} header')
        return await handler(request)
    return guarded


async def _body(request) -> dict:
    try:
        body = await request.json()
    except ValueError:
        raise refuse(400, 'bad_request', 'body must be JSON')
    if not isinstance(body, dict):
        raise refuse(400, 'bad_request', 'body must be a JSON object')
    return body


def _number(body: dict, name: str) -> float:
    v = body.get(name)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise refuse(400, 'bad_request', f'{name} must be a finite number')
    return float(v)


async def _blocking(fn, *args):
    """PyAV work runs off the event loop so ComfyUI's server keeps answering. Bad input is 400, a missing file 404,
    and a disk that refuses a write is JSON too (as the upload route answers it), never aiohttp's plain 500."""
    try:
        return await asyncio.to_thread(fn, *args)
    except FileNotFoundError:
        raise refuse(404, 'not_found', 'no such file')
    except (ValueError, av.error.FFmpegError) as e:
        raise refuse(400, 'bad_clip', str(e) or 'unreadable clip')
    except OSError as e:
        raise _disk_error(e)


def _disk_error(e: OSError) -> web.HTTPException:
    # A name the filesystem will not take is the request's fault; a full or failing disk is not.
    if e.errno in _NAME_ERRNOS:
        return refuse(400, 'refused', f'the file name cannot be used here: {e.strerror or e}')
    return refuse(500, 'write_failed', f'the file could not be written: {e.strerror or e}')


# What the page's scene-chain driver may ask for, by RunMedia method: how many arguments, and which of them is a file
# (or, for join, a list of files). Every op but probe writes a file into `dir`.
_MEDIA_OPS = {
    'probe': (1, run_media.probe),
    'cutWindow': (3, run_media.cut_window),
    'cutSound': (3, run_media.cut_sound),
    'lastFrames': (3, run_media.last_frames),
    'lastPicture': (2, run_media.last_picture),
    'join': (3, run_media.join),
}
_NAME_ERRNOS = {errno.ENAMETOOLONG, errno.EINVAL, getattr(errno, 'EILSEQ', errno.EINVAL)}
_RUN_DIR = re.compile(r'input/simplijutsu/runs/(?:take-[a-z0-9-]{6,64})/?')
_TAKE_DIR = re.compile(r'output/simplijutsu/(?:take-[a-z0-9-]{6,64})/?')


@dataclass
class Deps:
    repo: Path
    roots: Roots
    web_dir: Optional[Path] = None
    installer: Optional[Installer] = None
    upload_cap: int = uploads.MAX_UPLOAD_BYTES

    def __post_init__(self):
        self.repo = Path(self.repo)
        self.web_dir = Path(self.web_dir) if self.web_dir else self.repo / 'web'
        if self.installer is None:
            self.installer = Installer(self.roots, catalog.allowed_folders(catalog.load_pack(self.repo)))


def _present(roots: Roots, f: catalog.ModelFile) -> bool:
    return any((Path(d) / f.filename).is_file() for d in roots.model_dirs(f.folder))


def add_routes(routes: web.RouteTableDef, deps: Deps) -> None:
    def serve_web_file(name: str) -> web.StreamResponse:
        if not name or name != Path(name).name or name in ('.', '..'):
            raise refuse(400, 'refused', 'bad file name')
        base = deps.web_dir.resolve()
        target = (base / name).resolve()
        if target.parent != base or not target.is_file():
            raise refuse(404, 'not_found', 'not found')
        return web.FileResponse(target)

    @routes.get('/simplijutsu')
    async def page(_request):
        return serve_web_file('index.html')

    @routes.get('/simplijutsu/')
    async def page_with_slash(_request):
        # The page loads its files from /simplijutsu/..., so it lives at the one address without the slash.
        raise web.HTTPFound('/simplijutsu')

    @routes.get('/simplijutsu/api/pack')
    async def pack(_request):
        return web.json_response(catalog.load_pack(deps.repo))

    @routes.get('/simplijutsu/api/workflow/{name}')
    async def workflow(request):
        try:
            text = catalog.workflow_text(deps.repo, request.match_info['name'])
        except Refused as e:
            raise refuse(400, 'refused', str(e))
        return web.Response(text=text, content_type='text/plain')

    @routes.get('/simplijutsu/api/models/{preset_id}')
    async def models(request):
        files = catalog.preset_files(catalog.load_pack(deps.repo), request.match_info['preset_id'])
        if files is None:
            raise refuse(404, 'not_found', 'not found')
        # The url is the pack's own, so the page can tell a file it can install from one it cannot.
        rows = [{'folder': f.folder, 'filename': f.filename, 'url': f.url, 'bytes': f.bytes, 'present': _present(deps.roots, f)}
                for f in files]
        return web.json_response({'files': rows, 'ready': all(r['present'] for r in rows)})

    # The install input is the preset id alone: folder, filename and URL always come from the pack.
    @routes.post('/simplijutsu/api/models/{preset_id}/install')
    @require_page_header
    async def install(request):
        files = catalog.preset_files(catalog.load_pack(deps.repo), request.match_info['preset_id'])
        if files is None:
            raise refuse(404, 'not_found', 'not found')
        deps.installer.start(files)
        return web.json_response(deps.installer.state())

    @routes.get('/simplijutsu/api/install')
    async def install_state(_request):
        return web.json_response(deps.installer.state())

    @routes.post('/simplijutsu/api/install/cancel')
    @require_page_header
    async def install_cancel(_request):
        deps.installer.cancel()
        return web.json_response(deps.installer.state())

    def handle_path(body: dict, key: str = 'handle'):
        try:
            return resolve_handle(body.get(key), deps.roots)
        except Refused as e:
            raise refuse(400, 'refused', str(e))

    @routes.post('/simplijutsu/api/clip/probe')
    @require_page_header
    async def clip_probe(request):
        path = handle_path(await _body(request))
        return web.json_response({**await _blocking(clips.probe, path), 'cuts': []})

    @routes.post('/simplijutsu/api/clip/trim')
    @require_page_header
    async def clip_trim(request):
        body = await _body(request)
        path = handle_path(body)
        start, seconds = _number(body, 'start'), _number(body, 'seconds')
        out = await _blocking(clips.trim, path, start, seconds, clips.cache_dir(deps.roots))
        return web.json_response({'handle': handle_of(out, deps.roots)})

    @routes.post('/simplijutsu/api/clip/strip')
    @require_page_header
    async def clip_strip(request):
        body = await _body(request)
        path = handle_path(body)
        count, height = _number(body, 'count'), _number(body, 'height')
        r = await _blocking(clips.strip, path, count, height, clips.cache_dir(deps.roots))
        return web.json_response({'handle': handle_of(r['path'], deps.roots), 'count': r['count'],
                                  'tileWidth': r['tileWidth'], 'tileHeight': r['tileHeight']})

    @routes.post('/simplijutsu/api/file/to-input')
    @require_page_header
    async def file_to_input(request):
        body = await _body(request)
        src = handle_path(body)
        if not body['handle'].startswith('output/'):
            raise refuse(400, 'refused', 'source must be an output handle')
        dir_handle = body.get('dir')
        if not isinstance(dir_handle, str) or not dir_handle.startswith('input/'):
            raise refuse(400, 'refused', 'dir must be an input handle')
        try:
            dest_dir = resolve_handle(f'{dir_handle.rstrip("/")}/_', deps.roots, write=True).parent
        except Refused as e:
            raise refuse(400, 'refused', str(e))
        out = await _blocking(clips.copy_to_input, src, dest_dir)
        return web.json_response({'handle': handle_of(out, deps.roots)})

    @routes.post('/simplijutsu/api/upload')
    @require_page_header
    async def upload(request):
        """The raw body is the file, `?name=` its name. Read as it arrives (never read() or post(), which hold
        ComfyUI's body cap), so a clip of a few GB goes through; the answer is its handle."""
        name = request.query.get('name')
        if not name:
            raise refuse(400, 'bad_request', 'name is required')
        too_large = f'the file is larger than {deps.upload_cap} bytes'
        if request.content_length is not None and request.content_length > deps.upload_cap:
            raise refuse(413, 'too_large', too_large)
        try:
            dest_dir = resolve_handle(f'{uploads.UPLOADS_HANDLE_DIR}/_', deps.roots, write=True).parent
            safe = safe_file_name(name)
            out = await uploads.receive(request.content.iter_chunked(uploads.CHUNK_BYTES), dest_dir, safe, deps.upload_cap)
        except Refused as e:
            raise refuse(400, 'refused', str(e))
        except uploads.TooLarge:
            raise refuse(413, 'too_large', too_large)
        except uploads.Empty:
            raise refuse(400, 'bad_request', 'the file is empty')
        except OSError as e:
            raise _disk_error(e)
        return web.json_response({'handle': handle_of(out, deps.roots)})

    @routes.post('/simplijutsu/api/take/delete')
    @require_page_header
    async def take_delete(request):
        body = await _body(request)
        try:
            deleted = await asyncio.to_thread(clips.delete_take, body.get('takeId'), deps.roots)
        except Refused as e:
            raise refuse(400, 'refused', str(e))
        except OSError as e:
            raise _disk_error(e)
        return web.json_response({'deleted': deleted})

    @routes.post('/simplijutsu/api/take/hold')
    @require_page_header
    async def take_hold(request):
        """The take a scene saved, put where the next scene's loader reads it (takes.hold_take)."""
        body = await _body(request)
        try:
            held = await asyncio.to_thread(takes.hold_take, body.get('takeId'), body.get('saved'), deps.roots)
        except Refused as e:
            raise refuse(400, 'refused', str(e))
        except OSError as e:
            raise _disk_error(e)
        return web.json_response(held)

    def media_dir(value, op: str) -> Path:
        """A run's working folder under input, or (for join, whose result is the take's output) the take's folder
        under output. Nothing else is a place the media steps write."""
        ok = isinstance(value, str) and (_RUN_DIR.fullmatch(value) or (op == 'join' and _TAKE_DIR.fullmatch(value)))
        if not ok:
            raise refuse(400, 'refused', 'dir must be a run folder')
        try:
            return resolve_handle(f'{value.rstrip("/")}/_', deps.roots, write=True).parent
        except Refused as e:
            raise refuse(400, 'refused', str(e))

    def media_file(value) -> Path:
        try:
            return resolve_handle(value, deps.roots)
        except Refused as e:
            raise refuse(400, 'refused', str(e))

    @routes.post('/simplijutsu/api/media/{op}')
    @require_page_header
    async def media(request):
        op = request.match_info['op']
        if op not in _MEDIA_OPS:
            raise refuse(404, 'not_found', 'unknown media step')
        arity, fn = _MEDIA_OPS[op]
        body = await _body(request)
        args = body.get('args')
        if not isinstance(args, list) or len(args) != arity:
            raise refuse(400, 'bad_request', f'args must be a list of {arity}')
        if op == 'join':
            if not isinstance(args[0], list) or not 1 <= len(args[0]) <= run_media.MAX_SCENES:
                raise refuse(400, 'bad_request', 'scenes must be a list of handles')
            files = [media_file(h) for h in args[0]]
        else:
            files = media_file(args[0])
        call = [files, *args[1:]]
        if op != 'probe':
            call.append(media_dir(body.get('dir'), op))
        result = await _blocking(fn, *call)
        if op == 'probe':
            return web.json_response({'result': result})
        return web.json_response({'result': None if result is None else handle_of(result, deps.roots)})

    @routes.get('/simplijutsu/{file}')
    async def asset(request):
        return serve_web_file(request.match_info['file'])
