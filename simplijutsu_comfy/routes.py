"""The page and the small same-origin JSON API. Handlers only translate HTTP; the logic lives in the modules they call."""
from __future__ import annotations

import functools
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from aiohttp import web

from . import catalog
from .installer import Installer
from .paths import Refused, Roots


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

    @routes.get('/simplijutsu/{file}')
    async def asset(request):
        return serve_web_file(request.match_info['file'])
