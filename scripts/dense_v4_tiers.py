# v4 step 3: prep4.npz -> one tier GLB. COLOR_0 = rgb + class byte (bit7 ceiling, bits0-6 reveal t);
# COLOR_1 = octahedral normal (2 bytes) + label id + 255.
# Env: P=prep4.npz N=name V=voxel VC=ceiling voxel. Then: gltfpack -i N_raw.glb -o N.glb -cc -kn -km
import json, struct, sys, os, numpy as np
CB=int(os.environ.get('CB','0'))
P=np.load(os.environ.get('P','prep4.npz'));pos,rgb,cls,octn,lab=P['pos'],P['rgb'],P['cls'],P['oct'],P['lab']
ceil=cls>=128
def pick(vox,vc,seed=1):
    out=[]
    for m,v in ((~ceil,vox),(ceil,vc)):
        idx=np.nonzero(m)[0];q=np.floor((pos[idx]-pos.min(0))/v).astype(np.int64)
        k=(q[:,0]*4096+q[:,1])*4096+q[:,2];_,f=np.unique(k,return_index=True);out.append(idx[f])
    sel=np.concatenate(out)
    # morton-ish sort for compression
    q=np.floor((pos[sel]-pos.min(0))/float(os.environ.get('MC','0.02'))).astype(np.uint64)
    def spread(v):
        v=v&np.uint64(0x1fffff)
        v=(v|(v<<np.uint64(32)))&np.uint64(0x1f00000000ffff)
        v=(v|(v<<np.uint64(16)))&np.uint64(0x1f0000ff0000ff)
        v=(v|(v<<np.uint64(8)))&np.uint64(0x100f00f00f00f00f)
        v=(v|(v<<np.uint64(4)))&np.uint64(0x10c30c30c30c30c3)
        v=(v|(v<<np.uint64(2)))&np.uint64(0x1249249249249249)
        return v
    code=spread(q[:,0])|(spread(q[:,1])<<np.uint64(1))|(spread(q[:,2])<<np.uint64(2))
    sel=sel[np.argsort(code,kind='stable')]
    return sel
def write(path,sel):
    p=pos[sel].astype('<f4');c=np.concatenate([(rgb[sel].astype(np.uint16)>>CB<<CB).astype(np.uint8),cls[sel][:,None]],1).astype(np.uint8)
    d=np.concatenate([octn[sel],lab[sel][:,None],np.full((len(sel),1),255,np.uint8)],1).astype(np.uint8)
    n=len(sel);pb=p.tobytes();cb=c.tobytes();db=d.tobytes();buf=pb+cb+db
    g={'asset':{'version':'2.0','generator':'pcdemo-tools'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'name':'pointcloud'}],
       'meshes':[{'primitives':[{'attributes':{'POSITION':0,'COLOR_0':1,'COLOR_1':2},'mode':0}]}],'buffers':[{'byteLength':len(buf)}],
       'bufferViews':[{'buffer':0,'byteOffset':0,'byteLength':len(pb),'target':34962},{'buffer':0,'byteOffset':len(pb),'byteLength':len(cb),'target':34962},{'buffer':0,'byteOffset':len(pb)+len(cb),'byteLength':len(db),'target':34962}],
       'accessors':[{'bufferView':0,'componentType':5126,'count':n,'type':'VEC3','min':p.min(0).tolist(),'max':p.max(0).tolist()},
                    {'bufferView':1,'componentType':5121,'normalized':True,'count':n,'type':'VEC4'},
                    {'bufferView':2,'componentType':5121,'normalized':True,'count':n,'type':'VEC4'}]}
    j=json.dumps(g,separators=(',',':')).encode();j+=b' '*((4-len(j)%4)%4)
    with open(path,'wb') as f:
        f.write(struct.pack('<4sII',b'glTF',2,12+8+len(j)+8+len(buf)));f.write(struct.pack('<I4s',len(j),b'JSON'));f.write(j);f.write(struct.pack('<I4s',len(buf),b'BIN\0'));f.write(buf)
    return n
for name,v,vc in [(os.environ['N'],float(os.environ['V']),float(os.environ['VC']))]:
    sel=pick(v,vc);n=write(name+'_raw.glb',sel);print(name,n,os.path.getsize(name+'_raw.glb'))
