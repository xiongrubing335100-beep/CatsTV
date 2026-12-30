export async function loadModelBytes(name:string,url:string,signal?: AbortSignal){
 const cache=await globalThis.caches?.open("catstv-image-models-v1").catch(()=>undefined);
 const stored=await cache?.match(url);
 signal?.throwIfAborted();
 const res=stored??await fetch(url,{credentials:"omit",signal,referrerPolicy:"no-referrer"});
 if(!res.ok||res.headers.get("Content-Type")?.includes("text/html"))throw Error("模型下载失败 "+name);
 const bytes=new Uint8Array(await res.arrayBuffer());
 if(bytes.length<1000000)throw Error("模型文件不完整 "+name);
 if(!stored)await cache?.put(url,new Response(bytes)).catch(()=>{});
 return bytes;
}
