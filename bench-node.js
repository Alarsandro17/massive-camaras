// Mide RT-DETR con ONNX Runtime NATIVO en Node, para compararlo con el navegador.
const ort = require('onnxruntime-node');
const fs = require('fs');

const LADO = 640;

(async () => {
  console.log('\n  ONNX Runtime (Node) ' + (ort.env.versions?.common || '?'));
  console.log('  Proveedores: ' + (ort.listSupportedBackends
    ? ort.listSupportedBackends().map(b => b.name).join(', ') : 'cpu'));

  for (const [nombre, ruta] of [['int8', './modelos/rtdetr_q.onnx'], ['fp32', './modelos/rtdetr.onnx']]) {
    if (!fs.existsSync(ruta)) { console.log(`  ${nombre}: no encontrado`); continue; }

    const t0 = Date.now();
    const ses = await ort.InferenceSession.create(ruta, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      // Deja que ORT use todos los núcleos disponibles
      intraOpNumThreads: 0,
      interOpNumThreads: 0,
    });
    const carga = Date.now() - t0;

    const data = new Float32Array(3 * LADO * LADO).fill(0.5);
    const feed = { pixel_values: new ort.Tensor('float32', data, [1, 3, LADO, LADO]) };

    await ses.run(feed);                       // calentamiento
    const t = [];
    for (let i = 0; i < 8; i++) {
      const a = process.hrtime.bigint();
      await ses.run(feed);
      t.push(Number(process.hrtime.bigint() - a) / 1e6);
    }
    t.sort((a, b) => a - b);
    const med = t[Math.floor(t.length / 2)];

    console.log(`\n  --- ${nombre} ---`);
    console.log(`  carga:        ${carga} ms`);
    console.log(`  mediana:      ${med.toFixed(0)} ms   -> ${(1000 / med).toFixed(1)} fps por cámara`);
    console.log(`  min / max:    ${t[0].toFixed(0)} / ${t[t.length-1].toFixed(0)} ms`);
    console.log(`  camaras a 5fps: ~${Math.max(0, Math.floor(1000 / med / 5))}`);
    await ses.release?.();
  }
  console.log('');
})();
