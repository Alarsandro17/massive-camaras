const ort = require('onnxruntime-node');
const LADO = 640;
(async () => {
  for (const ep of ['dml', 'webgpu', 'cpu']) {
    for (const [nom, ruta] of [['fp32','./modelos/rtdetr.onnx'], ['int8','./modelos/rtdetr_q.onnx']]) {
      try {
        const t0 = Date.now();
        const ses = await ort.InferenceSession.create(ruta, {
          executionProviders: [ep], graphOptimizationLevel: 'all',
        });
        const carga = Date.now() - t0;
        const feed = { pixel_values: new ort.Tensor('float32', new Float32Array(3*LADO*LADO).fill(0.5), [1,3,LADO,LADO]) };
        await ses.run(feed); await ses.run(feed);
        const t = [];
        for (let i=0;i<8;i++){ const a=process.hrtime.bigint(); await ses.run(feed); t.push(Number(process.hrtime.bigint()-a)/1e6); }
        t.sort((a,b)=>a-b);
        const med = t[Math.floor(t.length/2)];
        console.log(`  ${ep.padEnd(7)} ${nom}  carga ${String(carga).padStart(5)} ms  |  mediana ${med.toFixed(0).padStart(5)} ms  ->  ${(1000/med).toFixed(1)} fps`);
        await ses.release?.();
      } catch (e) {
        console.log(`  ${ep.padEnd(7)} ${nom}  ERROR: ${String(e.message).slice(0,90)}`);
      }
    }
  }
})();
