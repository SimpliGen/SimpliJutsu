"""The page and the small same-origin JSON API. Handlers only translate HTTP; the logic lives in the modules they call."""
from __future__ import annotations

import asyncio
import functools
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

import av
from aiohttp import web

from . import catalog, clips
from .installer import Installer
from .paths import Refused, Roots, handle_of, resolve_handle


GUARD_HEADER = 'X-SimpliJutsu'


def require_page_header(handler):
    """Every state-changing route wears this. A browser page on another origin cannot add a custom header without
    a CORS preflight that ComfyUI does not grant, so a request without it is refused before anything starts."""
    @functools.wraps(handler)
    async def guarded(request):
        if request.headers.get(GUARD_HEADER) != '1':
            raise web.HTTPForbidden(text=f'missing {GUARD_HEADER} header')
        return await handler(request)
    return guarded


async def _body(request) -> dict:
    try:
        body = await request.json()
    except ValueError:
        raise web.HTTPBadRequest(text='body must be JSON')
    if not isinstance(body, dict):
        raise web.HTTPBadRequest(text='body must be a JSON object')
    return body


def _number(body: dict, name: str) -> float:
    v = body.get(name)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise web.HTTPBadRequest(text=f'{name} must be a finite number')
    return float(v)


async def _blocking(fn, *args):
    """PyAV work runs off the event loop so ComfyUI's server keeps answering. Bad input is 400, a missing file 404."""
    try:
        return await asyncio.to_thread(fn, *args)
    except FileNotFoundError:
        raise web.HTTPNotFound(text='no such file')
    except (ValueError, av.error.FFmpegError) as e:
        raise web.HTTPBadRequest(text=str(e) or 'unreadable clip')


@dataclass
class Deps:
    repo: Path
    roots: Roots
    web_dir: Optional[Path] = None
    installer: Optional[Installer] = None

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
            raise web.HTTPBadRequest(text='bad file name')
        base = deps.web_dir.resolve()
        target = (base / name).resolve()
        if target.parent != base or not target.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(target)

    @routes.get('/simplijutsu')
    async def page(_request):
        return serve_web_file('index.html')

    @routes.get('/simplijutsu/api/pack')
    async def pack(_request):
        return web.json_response(catalog.load_pack(deps.repo))

    @routes.get('/simplijutsu/api/workflow/{name}')
    async def workflow(request):
        try:
            text = catalog.workflow_text(deps.repo, request.match_info['name'])
        except Refused as e:
            raise web.HTTPBadRequest(text=str(e))
        return web.Response(text=text, content_type='text/plain')

    @routes.get('/simplijutsu/api/models/{preset_id}')
    async def models(request):
        files = catalog.preset_files(catalog.load_pack(deps.repo), request.match_info['preset_id'])
        if files is None:
            raise web.HTTPNotFound()
        rows = [{'folder': f.folder, 'filename': f.filename, 'bytes': f.bytes, 'present': _present(deps.roots, f)}
                for f in files]
        return web.json_response({'files': rows, 'ready': all(r['present'] for r in rows)})

    # The install input is the preset id alone: folder, filename and URL always come from the pack.
    @routes.post('/simplijutsu/api/models/{preset_id}/install')
    @require_page_header
    async def install(request):
        files = catalog.preset_files(catalog.load_pack(deps.repo), request.match_info['preset_id'])
        if files is None:
            raise web.HTTPNotFound()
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
            raise web.HTTPBadRequest(text=str(e))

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
            raise web.HTTPBadRequest(text='source must be an output handle')
        dir_handle = body.get('dir')
        if not isinstance(dir_handle, str) or not dir_handle.startswith('input/'):
            raise web.HTTPBadRequest(text='dir must be an input handle')
        try:
            dest_dir = resolve_handle(f'{dir_handle.rstrip("/")}/_', deps.roots, write=True).parent
        except Refused as e:
            raise web.HTTPBadRequest(text=str(e))
        out = await _blocking(clips.copy_to_input, src, dest_dir)
        return web.json_response({'handle': handle_of(out, deps.roots)})

    @routes.post('/simplijutsu/api/take/delete')
    @require_page_header
    async def take_delete(request):
        body = await _body(request)
        try:
            deleted = await asyncio.to_thread(clips.delete_take, body.get('takeId'), deps.roots)
        except Refused as e:
            raise web.HTTPBadRequest(text=str(e))
        return web.json_response({'deleted': deleted})

    @routes.get('/simplijutsu/{file}')
    async def asset(request):
        return serve_web_file(request.match_info['file'])
