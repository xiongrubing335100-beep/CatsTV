/// <reference path="../../../../node_modules/onnxruntime-web/types.d.ts" />
import * as ort from "onnxruntime-web";
import { loadIsnetWeights } from "./isnetWeights";
import { refineEdges, type CutoutSettings } from "./cutoutCore";

ort.env.wasm.numThreads = self.crossOriginIsolated ? 4 : 1;
ort.env.wasm.wasmPaths = {
    mjs: new URL("../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs",import.meta.url).href,
    wasm: new URL("../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm",import.meta.url).href,
};
function progress(percent:number,text:string) {
    self.postMessage({percent,text});
}
async function applyMask(canvas:OffscreenCanvas, device:"gpu"|"cpu") {
    const weights=await loadIsnetWeights(p=>progress(5+Math.round(0.5*p),"加载模型: "+p+"%"));
    progress(58,"正在加载模型...");
    const session=await ort.InferenceSession.create(weights,{executionProviders:device==="gpu"?["webgpu","wasm"]:["wasm"]});
    const size=1024, area=size*size;
    const scaled=new OffscreenCanvas(size,size);
    const ctx=scaled.getContext("2d")!;
    ctx.drawImage(canvas,0,0,size,size);
    const pixels=ctx.getImageData(0,0,size,size);
    const input=new Float32Array(area*3);
    for(let i=0;i<area;i++) {
        for (let c=0;c<3;c++) input[c*area+i]=(pixels.data[i*4+c]-128)/256;
    }
    progress(70,"正在本机推理...");
    try {
        const outputs=await session.run({input:new ort.Tensor("float32",input,[1,3,size,size])},["output"]);
        const alpha=outputs.output.data as Float32Array;
        if(alpha.length!==area) throw Error("ISNet 输出尺寸异常");
        for(let i=0;i<area;i++) pixels.data[i*4+3]=alpha[i]*255;
        ctx.putImageData(pixels,0,0);
        const out=canvas.getContext("2d")!;
        out.globalCompositeOperation="destination-in";
        out.imageSmoothingQuality="high";
        out.drawImage(scaled,0,0,canvas.width,canvas.height);
    } finally {
        await session.release();
    }
}
self.onmessage = async ({data}:{data:{image:ImageBitmap;device:"gpu"|"cpu";settings:CutoutSettings;masked:boolean}}) => {
    try {
        const {image,settings,device,masked}=data;
        const {width,height}=image;
        const canvas=new OffscreenCanvas(width,height);
        const ctx=canvas.getContext("2d",{willReadFrequently:true})!;
        ctx.drawImage(image,0,0);
        image.close();
        if(!masked) await applyMask(canvas,device);
        if(settings.enabled) {
            progress(87,"优化边缘...");
            const pixels=ctx.getImageData(0,0,width,height);
            refineEdges(pixels.data,width,height,settings);
            ctx.putImageData(pixels,0,0);
        }
        progress(95,"正在导出...");
        self.postMessage({blob:await canvas.convertToBlob({type:"image/png"})});
    } catch(error) {
        self.postMessage({error:error instanceof Error?error.message:"智能抠图失败"});
    }
};
