export interface RecordedAudio {
  audioBase64: string;
  mimeType: string;
  format: 'wav';
  durationSec: number;
}

const TARGET_SAMPLE_RATE = 16000;
const MAX_RECORDING_SEC = 60;

function mergeFloat32Chunks(chunks: Float32Array[], totalLength: number): Float32Array {
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function downsampleBuffer(
  buffer: Float32Array,
  inputRate: number,
  outputRate: number,
): Float32Array {
  if (outputRate >= inputRate) return buffer;
  const ratio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWavBase64(samples: Float32Array, sampleRate: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class VoiceRecorderSession {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private inputSampleRate = 48000;
  private startedAt = 0;
  private maxTimer: number | null = null;
  private stopped = false;

  async start(onMaxDurationReached?: () => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前环境不支持麦克风录音，请按 Win + H 使用系统语音输入');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    const AudioCtx = window.AudioContext;
    const context = new AudioCtx();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);

    this.stream = stream;
    this.context = context;
    this.source = source;
    this.processor = processor;
    this.inputSampleRate = context.sampleRate;
    this.chunks = [];
    this.totalSamples = 0;
    this.startedAt = Date.now();
    this.stopped = false;

    processor.onaudioprocess = (event) => {
      if (this.stopped) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.chunks.push(copy);
      this.totalSamples += copy.length;
    };

    source.connect(processor);
    processor.connect(context.destination);

    if (onMaxDurationReached) {
      this.maxTimer = window.setTimeout(() => {
        if (!this.stopped) onMaxDurationReached();
      }, MAX_RECORDING_SEC * 1000);
    }
  }

  stop(): RecordedAudio {
    const durationSec = Math.max(
      1,
      Math.round((Date.now() - this.startedAt) / 1000),
    );
    const raw = mergeFloat32Chunks(this.chunks, this.totalSamples);
    this.cleanup();
    const downsampled = downsampleBuffer(
      raw,
      this.inputSampleRate,
      TARGET_SAMPLE_RATE,
    );
    const audioBase64 = encodeWavBase64(downsampled, TARGET_SAMPLE_RATE);
    return {
      audioBase64,
      mimeType: 'audio/wav',
      format: 'wav',
      durationSec,
    };
  }

  cancel(): void {
    this.cleanup();
  }

  private cleanup(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.maxTimer !== null) {
      window.clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
      if (this.processor) this.processor.onaudioprocess = null;
    } catch {
      // Ignore disconnect errors
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close().catch(() => {});
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.context = null;
    this.chunks = [];
    this.totalSamples = 0;
  }
}
