import json, struct
import numpy as np

def write_glb(path, pos, rgba, cls):
    n = len(pos)
    cls4 = np.zeros((n, 4), np.uint8); cls4[:, 0] = cls          # stride 4 for vertex attribute alignment
    views = [pos.astype('<f4').tobytes(), rgba.astype(np.uint8).tobytes(), cls4.tobytes()]
    offs, buf = [], b''
    for v in views:
        offs.append(len(buf)); buf += v + b'\0' * ((4 - len(v) % 4) % 4)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'pcdemo-tools pts_to_glb'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0, 'name': 'pointcloud'}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'COLOR_0': 1, '_CLASS': 2}, 'mode': 0}]}],
        'buffers': [{'byteLength': len(buf)}],
        'bufferViews': [
            {'buffer': 0, 'byteOffset': offs[0], 'byteLength': len(views[0]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[1], 'byteLength': len(views[1]), 'target': 34962},
            {'buffer': 0, 'byteOffset': offs[2], 'byteLength': len(views[2]), 'byteStride': 4, 'target': 34962}],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': n, 'type': 'VEC3',
             'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()},
            {'bufferView': 1, 'componentType': 5121, 'normalized': True, 'count': n, 'type': 'VEC4'},
            {'bufferView': 2, 'componentType': 5121, 'count': n, 'type': 'SCALAR'}]}
    j = json.dumps(gltf, separators=(',', ':')).encode(); j += b' ' * ((4 - len(j) % 4) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(j) + 8 + len(buf)))
        f.write(struct.pack('<I4s', len(j), b'JSON')); f.write(j)
        f.write(struct.pack('<I4s', len(buf), b'BIN\0')); f.write(buf)

