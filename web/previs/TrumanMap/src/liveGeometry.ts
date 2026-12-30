import { Box3, Raycaster, Vector3, type Object3D, type PerspectiveCamera, type Intersection } from "three";
import { createCollisionShape, transformCollisionShape, intersectsCollision } from "./sceneCollision";
import type { SceneDocument } from "./sceneDocument";

export function inspectFrame(doc:SceneDocument, lens:PerspectiveCamera, root:(id:string)=>Object3D|undefined,
  hitVisible:(hit:Intersection)=>boolean, inside:(x:number,y:number,z:number)=>boolean, ids?:string[]) {
  lens.updateMatrixWorld(true);
  const eye = lens.getWorldPosition(new Vector3());
  const entries = doc.objects.flatMap(o=>{
    const node = root(o.id);
    if(!node?.visible || !o.visible) return [];
    node.updateWorldMatrix(true,true);
    return [{id:o.id,name:o.name,node}];
  });
  const byRoot = new Map(entries.map(e=>[e.node,e.id]));
  function project(v:Vector3){
    const p=v.clone().project(lens);
    return {u:(p.x+1)/2,v:(1-p.y)/2,inFrame:Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1};
  }
  const contacts:{ids:string[];names:string[];depth:number}[]=[];
  const actors=new Set(doc.life?.tracks?.map(t=>t.objectId));
  const shapes=new Map<string,ReturnType<typeof transformCollisionShape>>();
  function body(e:typeof entries[number]){
    if(!shapes.has(e.id)) shapes.set(e.id,transformCollisionShape(createCollisionShape(e.node),e.node.matrixWorld));
    return shapes.get(e.id)!;
  }
  const checked=new Set<string>();
  for(const active of entries){
    if(!actors.has(active.id) || (ids && !ids.includes(active.id)))continue;
    const a=body(active);
    for(const other of entries){
      if(other===active)continue;
      const key=JSON.stringify([active.id,other.id].sort());
      if(checked.has(key))continue;
      checked.add(key);
      if(!shapes.has(other.id) && !a.bounds.intersectsBox(new Box3().setFromObject(other.node))) continue;
      const b=body(other);
      if(!a.bounds.intersectsBox(b.bounds))continue;
      const size=a.bounds.clone().intersect(b.bounds).getSize(new Vector3());
      const depth=Math.min(size.x,size.y,size.z);
      if(depth>.035 && intersectsCollision(a,b))contacts.push({ids:[active.id,other.id],names:[active.name,other.name],depth});
    }
  }
  const objects=entries.filter(e=>!ids || ids.includes(e.id)).map(({node,id,name})=>{
    const bounds=new Box3().setFromObject(node,true);
    const bones:{name:string;parent:string;position:number[];screen:ReturnType<typeof project>}[]=[];
    const origin=node.getWorldPosition(new Vector3());
    const target=bounds.getCenter(new Vector3());
    node.traverse(b=>{
      if(b.type!=="Bone") return;
      const pos=b.getWorldPosition(new Vector3());
      bones.push({name:b.name,parent:b.parent?.name??"",position:pos.toArray(),screen:project(pos)});
      if(b.name==="head") target.copy(pos);
    });
    const direction=target.clone().sub(eye);
    const ray=new Raycaster(eye,direction.clone().normalize(),lens.near,Math.max(0,direction.length()-0.01));
    const hit=ray.intersectObjects(entries.filter(e=>e.id!==id).map(e=>e.node),true).find(hitVisible);
    let blocker=hit?.object as Object3D | null | undefined;
    while(blocker && !byRoot.has(blocker)) blocker=blocker.parent;
    const corners=[];
    for(const x of [bounds.min.x,bounds.max.x]) for(const y of [bounds.min.y,bounds.max.y])
      for(const z of [bounds.min.z,bounds.max.z]) corners.push(project(new Vector3(x,y,z)));
    return {id,name,position:origin.toArray(),forward:node.getWorldDirection(new Vector3()).toArray(),
      min:bounds.min.toArray(),max:bounds.max.toArray(),size:bounds.getSize(new Vector3()).toArray(),
      bones,corners,screen:project(target),blockedBy:blocker?byRoot.get(blocker):undefined,
      path:doc.life?.tracks?.find(t=>t.objectId===id)?.points.map(p=>project(new Vector3(...p)))};
  });
  const distances=ids && ids.length<=32 ? objects.flatMap((a,i)=>objects.slice(i+1).map(b=>{
    const gap=a.min.map((v,j)=>Math.max(0,v-b.max[j]!,b.min[j]!-a.max[j]!));
    return {ids:[a.id,b.id],originMeters:Math.hypot(...a.position.map((x,j)=>x-b.position[j]!)),boundsGapMeters:Math.hypot(...gap)};
  })) : undefined;
  return {contacts,distances,cameraInside:inside(eye.x,eye.y,eye.z),cameraPosition:eye.toArray(),objects};
}
export type FrameReport = ReturnType<typeof inspectFrame>;

