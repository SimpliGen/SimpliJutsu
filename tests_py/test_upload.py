import errno

import pytest
from aiohttp import web

from simplijutsu_comfy.paths import MAX_NAME_BYTES, Refused, safe_file_name
from simplijutsu_comfy.routes import GUARD_HEADER, Deps, add_routes
from simplijutsu_comfy import uploads
from simplijutsu_comfy.uploads import MAX_UPLOAD_BYTES

HDR = {GUARD_HEADER: '1'}
CAP = 64


@pytest.fixture
async def client(aiohttp_client, repo, roots, tmp_path):
    table = web.RouteTableDef()
    add_routes(table, Deps(repo=repo, roots=roots, web_dir=tmp_path, upload_cap=CAP))
    # ComfyUI's own cap on a read body is far below a phone clip; the route must never hit it.
    app = web.Application(client_max_size=16)
    app.add_routes(table)
    return await aiohttp_client(app)


def uploads_dir(roots):
    return roots.input_dir / 'simplijutsu' / 'uploads'


async def post(client, name, data, headers=HDR):
    return await client.post('/simplijutsu/api/upload', params={'name': name}, data=data, headers=headers)


async def chunked(data, size=8):
    for i in range(0, len(data), size):
        yield data[i:i + size]


def test_the_default_cap_is_8_gb():
    assert MAX_UPLOAD_BYTES == 8 * 1024 ** 3


async def test_upload_streams_past_the_servers_body_cap_and_keeps_the_name(client, roots):
    res = await post(client, 'My clip ü.mp4', b'v' * 40)
    assert res.status == 200
    body = await res.json()
    assert body == {'handle': 'input/simplijutsu/uploads/My clip ü.mp4'}
    assert (uploads_dir(roots) / 'My clip ü.mp4').read_bytes() == b'v' * 40
    assert [p.name for p in uploads_dir(roots).iterdir()] == ['My clip ü.mp4']


async def test_a_chunked_body_is_received_whole(client, roots):
    res = await post(client, 'a.mp4', chunked(b'0123456789' * 5))
    assert res.status == 200
    assert (uploads_dir(roots) / 'a.mp4').read_bytes() == b'0123456789' * 5


async def test_a_second_upload_of_the_same_name_gets_a_numbered_name(client, roots):
    first = await (await post(client, 'a.mp4', b'one')).json()
    second = await (await post(client, 'a.mp4', b'two')).json()
    third = await (await post(client, 'a.mp4', b'three')).json()
    assert first['handle'] == 'input/simplijutsu/uploads/a.mp4'
    assert second['handle'] == 'input/simplijutsu/uploads/a (1).mp4'
    assert third['handle'] == 'input/simplijutsu/uploads/a (2).mp4'
    assert (uploads_dir(roots) / 'a.mp4').read_bytes() == b'one'
    assert (uploads_dir(roots) / 'a (1).mp4').read_bytes() == b'two'


async def test_a_name_left_by_a_cut_off_upload_is_not_reused(client, roots):
    uploads_dir(roots).mkdir(parents=True)
    (uploads_dir(roots) / 'a.mp4.part').write_bytes(b'half')
    body = await (await post(client, 'a.mp4', b'whole')).json()
    assert body['handle'] == 'input/simplijutsu/uploads/a (1).mp4'
    assert (uploads_dir(roots) / 'a.mp4.part').read_bytes() == b'half'


async def test_without_the_header_is_403_and_nothing_written(client, roots):
    res = await post(client, 'a.mp4', b'x', headers={})
    assert res.status == 403
    assert (await res.json())['code'] == 'forbidden'
    assert not uploads_dir(roots).exists()


async def test_over_the_cap_by_length_is_413_and_nothing_left(client, roots):
    res = await post(client, 'big.mp4', b'x' * (CAP + 1))
    assert res.status == 413
    assert (await res.json())['code'] == 'too_large'
    assert not uploads_dir(roots).exists() or list(uploads_dir(roots).iterdir()) == []


async def test_over_the_cap_while_streaming_is_413_and_the_part_is_removed(client, roots):
    res = await post(client, 'big.mp4', chunked(b'x' * (CAP * 2)))
    assert res.status == 413
    body = await res.json()
    assert body['code'] == 'too_large' and body['message']
    assert list(uploads_dir(roots).iterdir()) == []


async def test_exactly_the_cap_is_taken(client, roots):
    res = await post(client, 'edge.mp4', chunked(b'x' * CAP))
    assert res.status == 200


async def test_an_empty_body_is_refused(client, roots):
    res = await post(client, 'a.mp4', b'')
    assert res.status == 400
    assert (await res.json())['code'] == 'bad_request'
    assert list(uploads_dir(roots).iterdir()) == []


async def test_a_missing_name_is_refused(client):
    res = await client.post('/simplijutsu/api/upload', data=b'x', headers=HDR)
    assert res.status == 400
    assert (await res.json())['code'] == 'bad_request'


@pytest.mark.parametrize('name, expected', [
    ('../../evil.mp4', 'evil.mp4'),
    ('C:\\Users\\me\\clip.mp4', 'clip.mp4'),
    ('a:b?.mp4', 'a_b_.mp4'),
    ('clip.mp4. ', 'clip.mp4'),
    ('CON.mp4', '_CON.mp4'),
    ('nul', '_nul'),
    ('..', 'upload'),
    ('', 'upload'),
    ('tab\there.mp4', 'tab_here.mp4'),
    ('Ünïcode clip 漢字.mov', 'Ünïcode clip 漢字.mov'),
])
def test_safe_file_name(name, expected):
    assert safe_file_name(name) == expected


def test_safe_file_name_keeps_a_long_name_short_with_its_extension():
    out = safe_file_name('a' * 400 + '.mp4')
    assert out.endswith('.mp4') and len(out.encode('utf-8')) == MAX_NAME_BYTES


@pytest.mark.parametrize('name', ['漢' * 120 + '.mp4', '😀' * 150 + '.mp4', 'é' * 300 + '.mov', 'a' * 400])
def test_safe_file_name_fits_every_filesystem_with_room_for_a_suffix(name):
    out = safe_file_name(name)
    assert len(out.encode('utf-8')) <= MAX_NAME_BYTES
    # Room for ' (9999)' and '.part' under the 255 limit of ext4, APFS (bytes) and NTFS (UTF-16 units).
    assert len((out + ' (9999).part').encode('utf-8')) <= 255
    assert len((out + ' (9999).part').encode('utf-16-le')) // 2 <= 255
    ext = '.' + name.rpartition('.')[2] if '.' in name else ''
    assert out.endswith(ext)
    assert out.encode('utf-8').decode('utf-8') == out  # no character split
    assert out[:-len(ext) or None] and set(out[:-len(ext) or None]) == set(name[:-len(ext) or None])


def test_safe_file_name_replaces_a_lone_surrogate():
    assert safe_file_name('a\ud800b.mp4') == 'a_b.mp4'


def test_safe_file_name_refuses_what_is_not_text():
    with pytest.raises(Refused):
        safe_file_name(None)


async def test_a_path_in_the_name_lands_in_uploads_only(client, roots, tmp_path):
    res = await post(client, '../../../escape.mp4', b'x')
    assert res.status == 200
    assert (await res.json())['handle'] == 'input/simplijutsu/uploads/escape.mp4'
    assert not (tmp_path / 'escape.mp4').exists()


async def test_a_long_cjk_name_uploads(client, roots):
    res = await post(client, '漢' * 120 + '.mp4', b'v')
    assert res.status == 200
    handle = (await res.json())['handle']
    assert handle.startswith('input/simplijutsu/uploads/漢') and handle.endswith('.mp4')
    assert (roots.input_dir / handle.removeprefix('input/')).read_bytes() == b'v'
    second = await post(client, '漢' * 120 + '.mp4', b'w')
    assert second.status == 200
    assert (await second.json())['handle'].endswith(' (1).mp4')


@pytest.mark.parametrize('error, status, code', [
    (OSError(errno.ENOSPC, 'No space left on device'), 500, 'write_failed'),
    (OSError(errno.ENAMETOOLONG, 'File name too long'), 400, 'refused'),
])
async def test_a_disk_error_is_a_json_answer_not_a_bare_500(client, monkeypatch, error, status, code):
    def broken(*_args):
        raise error
    monkeypatch.setattr(uploads, '_reserve', broken)
    res = await post(client, 'a.mp4', b'v')
    assert res.status == status
    body = await res.json()
    assert body['code'] == code and body['message']


async def test_a_write_that_fails_midway_leaves_no_part(client, roots, monkeypatch):
    real = uploads._reserve

    def reserve(*args):
        final, part, handle = real(*args)

        class Failing:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                handle.close()

            def write(self, _chunk):
                raise OSError(errno.EIO, 'I/O error')
        return final, part, Failing()
    monkeypatch.setattr(uploads, '_reserve', reserve)
    res = await post(client, 'a.mp4', b'v' * 10)
    assert res.status == 500
    assert (await res.json())['code'] == 'write_failed'
    assert list(uploads_dir(roots).iterdir()) == []
