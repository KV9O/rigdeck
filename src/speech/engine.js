'use strict';
// The speech engine, sherpa-onnx. Its program files sit outside the app package so the system can load them.
const path = require('node:path');
function addon() {
  const name = `sherpa-onnx-${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
  return require(__dirname.includes('app.asar') ? path.join(process.resourcesPath, 'speech', 'sherpa-onnx.node') : name);
}
function load(dir, threads = 2) {
  const x = addon(), at = (f) => path.join(dir, f);
  const h = x.createOnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') }, tokens: at('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0 },
    // The small penalty for staying silent brings back words lost in noise and fading.
    decodingMethod: 'greedy_search', blankPenalty: 1, enableEndpoint: false
  });
  if (!h) throw new Error('The speech model could not be opened');
  return {
    open() {
      const s = x.createOnlineStream(h), hear = (f) => {
        x.acceptWaveformOnline(s, { sampleRate: 16000, samples: f });
        while (x.isOnlineStreamReady(h, s)) x.decodeOnlineStream(h, s);
        const r = JSON.parse(x.getOnlineStreamResultAsJson(h, s));
        return { text: r.text.trim(), tokens: r.tokens, times: r.timestamps };
      };
      return { hear, end: () => hear(new Float32Array(16000)) };   // a second of silence brings out the last word
    }
  };
}
// Describes a voice as a list of numbers, close together for the same person.
function loadVoices(file) {
  const x = addon(), h = x.createSpeakerEmbeddingExtractor({ model: file, numThreads: 1, debug: false, provider: 'cpu' });
  if (!h) throw new Error('The voice model could not be opened');
  return (f) => {
    const s = x.speakerEmbeddingExtractorCreateStream(h);
    x.acceptWaveformOnline(s, { sampleRate: 16000, samples: f }); x.inputFinished(s);
    return x.speakerEmbeddingExtractorComputeEmbedding(h, s, false);
  };
}
module.exports = { load, loadVoices };
