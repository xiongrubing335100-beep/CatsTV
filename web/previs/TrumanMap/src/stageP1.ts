import {z} from "zod";
import {actSchema} from "./acting";
import {partSchema} from "./componentsP1";
import type {SceneDocument} from "./sceneDocument";

import {librarySchema,curveSchema} from "./libraryP1";
export const stageAct=z.union([actSchema.safeExtend({curve:curveSchema}),librarySchema]);
export const stagePart=partSchema.safeExtend({curve:curveSchema});
export const stageSchema=z.strictObject({
  acts:z.array(stageAct).max(4096).default([]),
  parts:z.array(stagePart).max(4096).default([]),
  cinema:z.boolean().default(false),
  origin:z.number().finite().optional()
}).superRefine((s,ctx)=>{
  const seen=new Set<string>();
  for(const row of [...s.acts,...s.parts]){
    if(seen.has(row.id)||row.start<0||row.end<=row.start||row.end>86400)
      ctx.addIssue({code:"custom",message:"表演编号重复，或时间范围无效 "+row.id});
    seen.add(row.id);
  }
});
export type Stage=z.infer<typeof stageSchema>;
export function depends(row:Stage["acts"][number]|Stage["parts"][number]){
  return [row.actor,row.target,"prop" in row?row.prop:undefined].filter((id):id is string=>!!id);
}
export function pruneStage(doc:SceneDocument,previous:SceneDocument){
  if(!doc.stage || doc.objects===previous.objects)return doc;
  const ids=new Set(doc.objects.map(o=>o.id));
  const removed=new Set(previous.objects.filter(o=>!ids.has(o.id)).map(o=>o.id));
  if(!removed.size)return doc;
  const keep=(row:Stage["acts"][number]|Stage["parts"][number])=>!depends(row).some(id=>removed.has(id));
  return {...doc,stage:{...doc.stage,acts:doc.stage.acts.filter(keep),parts:doc.stage.parts.filter(keep)}};
}
export function stageEnd(s?:Stage){
  return s?Math.max(0,...s.acts.map(a=>a.end),...s.parts.map(a=>a.end)):0;
}

