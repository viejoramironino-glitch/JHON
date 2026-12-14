import { COUNTRIES, type ChannelItem } from '../types.ts';

export interface EqSettings {
  preset: 'normal' | 'cinema' | 'sports' | 'news';
  bass: number; // -12 to +12 dB
  mid: number;
  treble: number;
  gain: number; // 0.5 to 1.8
}

export const EQ_PRESETS: Record<EqSettings['preset'], Omit<EqSettings, 'preset'>> = {
  normal: { bass: 0, mid: 0, treble: 0, gain: 1.0 },
  cinema: { bass: 6, mid: -1, treble: 4, gain: 1.15 },
  sports: { bass: 4, mid: 3, treble: 5, gain: 1.2 },
  news: { bass: -3, mid: 6, treble: 2, gain: 1.1 },
};

export type QualityTier = '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD';

export const QUALITY_DIMENSIONS: Record<QualityTier, { width: number; height: number }> = {
  '10K': { width: 3840, height: 2160 },
  '8K': { width: 3200, height: 1800 },
  '4K': { width: 2560, height: 1440 },
  FHD: { width: 1920, height: 1080 },
  HD: { width: 1280, height: 720 },
  SD: { width: 640, height: 360 },
};

export interface BroadcastEngineHandle {
  stream: MediaStream;
  setEq: (eq: EqSettings) => void;
  setMuted: (muted: boolean) => void;
  setPaused: (paused: boolean) => void;
  setQuality: (quality: QualityTier) => void;
  getResolution: () => { width: number; height: number };
  destroy: () => void;
}

/**
 * Built-in Broadcast A/V Synthesizer + Web Audio 3-Band EQ Plugin.
 * Produces a live 30fps MediaStream with dynamic resolution scaling (SD to 10K/UHD),
 * animated TV broadcast graphics, live audio spectrum, and stereo Web Audio synthesis.
 */
export function createBroadcastAVEngine(
  channel: ChannelItem,
  meta: { baseFreqHz: number; tempoBpm: number; genre: string },
  initialEq: EqSettings,
  initialMuted: boolean,
  initialQuality: QualityTier = channel.quality
): BroadcastEngineHandle {
  let activeQuality: QualityTier = initialQuality;
  const initialDims = QUALITY_DIMENSIONS[activeQuality] || QUALITY_DIMENSIONS.HD;
  const canvas = document.createElement('canvas');
  canvas.width = initialDims.width;
  canvas.height = initialDims.height;
  const ctx = canvas.getContext('2d')!;

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();

  // 3-Band Equalizer Plugin Chain
  const bassFilter = audioCtx.createBiquadFilter();
  bassFilter.type = 'lowshelf';
  bassFilter.frequency.value = 180;

  const midFilter = audioCtx.createBiquadFilter();
  midFilter.type = 'peaking';
  midFilter.frequency.value = 1100;
  midFilter.Q.value = 1.0;

  const trebleFilter = audioCtx.createBiquadFilter();
  trebleFilter.type = 'highshelf';
  trebleFilter.frequency.value = 4200;

  const masterGain = audioCtx.createGain();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 64;

  bassFilter.connect(midFilter);
  midFilter.connect(trebleFilter);
  trebleFilter.connect(masterGain);
  masterGain.connect(analyser);
  analyser.connect(dest);

  let isMuted = initialMuted;
  let isPaused = false;
  let currentGain = initialEq.gain;

  const applyEq = (eq: EqSettings) => {
    bassFilter.gain.value = eq.bass;
    midFilter.gain.value = eq.mid;
    trebleFilter.gain.value = eq.treble;
    currentGain = eq.gain;
    masterGain.gain.value = isMuted || isPaused ? 0 : 0.22 * currentGain;
  };
  applyEq(initialEq);

  // Subtle ambient broadcast harmonic oscillators
  const osc1 = audioCtx.createOscillator();
  const osc2 = audioCtx.createOscillator();
  const osc3 = audioCtx.createOscillator();
  const oscGain = audioCtx.createGain();

  osc1.type = 'sine';
  osc2.type = 'triangle';
  osc3.type = 'sine';

  osc1.frequency.value = meta.baseFreqHz;
  osc2.frequency.value = meta.baseFreqHz * 1.25; // major third
  osc3.frequency.value = meta.baseFreqHz * 1.5; // fifth

  oscGain.gain.value = 0.25;
  osc1.connect(oscGain);
  osc2.connect(oscGain);
  osc3.connect(oscGain);
  oscGain.connect(bassFilter);

  osc1.start();
  osc2.start();
  osc3.start();

  // Gentle broadcast chord progression modulation
  const chords = [1, 1.122, 1.26, 1.335];
  let step = 0;
  const intervalMs = Math.round((60 / meta.tempoBpm) * 2000);
  const chordTimer = window.setInterval(() => {
    if (isPaused) return;
    step = (step + 1) % chords.length;
    const ratio = chords[step];
    const now = audioCtx.currentTime;
    osc1.frequency.setTargetAtTime(meta.baseFreqHz * ratio, now, 0.35);
    osc2.frequency.setTargetAtTime(meta.baseFreqHz * ratio * 1.25, now, 0.35);
    osc3.frequency.setTargetAtTime(meta.baseFreqHz * ratio * 1.5, now, 0.35);
  }, intervalMs);

  // Video Frame Renderer (30 fps)
  const countryInfo = COUNTRIES.find((c) => c.code === channel.countryCode);
  const countryLabel = countryInfo
    ? `${countryInfo.flag} ${countryInfo.name.toUpperCase()}`
    : channel.countryCode === 'MX'
      ? '🇲🇽 MÉXICO CINE'
      : '🌎 SEÑAL INTERNACIONAL';

  const freqData = new Uint8Array(analyser.frequencyBinCount);
  let frame = 0;
  let rafId = 0;

  const drawFrame = () => {
    if (!isPaused) {
      frame++;
      analyser.getByteFrequencyData(freqData);
    }

    ctx.save();
    ctx.setTransform(canvas.width / 1280, 0, 0, canvas.height / 720, 0, 0);

    // Background gradient themed to channel accentColor
    const bg = ctx.createLinearGradient(0, 0, 1280, 720);
    bg.addColorStop(0, '#090D15');
    bg.addColorStop(0.55, '#0F1624');
    bg.addColorStop(1, '#070A10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1280, 720);

    // Subtle animated broadcast studio light sweep
    const sweepX = 640 + Math.sin(frame * 0.015) * 320;
    const sweepY = 300 + Math.cos(frame * 0.011) * 90;
    const glow = ctx.createRadialGradient(sweepX, sweepY, 20, sweepX, sweepY, 480);
    glow.addColorStop(0, `${channel.accentColor}44`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1280, 720);

    // Category-specific subtle motion geometry
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    if (channel.category === 'football') {
      // Tactical pitch lines motion
      ctx.strokeRect(180, 130, 920, 410);
      ctx.beginPath();
      ctx.moveTo(640, 130);
      ctx.lineTo(640, 540);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(640, 335, 78, 0, Math.PI * 2);
      ctx.stroke();
      // Animated ball marker
      const bx = 640 + Math.sin(frame * 0.04) * 280;
      const by = 335 + Math.cos(frame * 0.055) * 110;
      ctx.fillStyle = '#10B981';
      ctx.beginPath();
      ctx.arc(bx, by, 10, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Broadcast signal rings
      const pulseR = 110 + Math.sin(frame * 0.04) * 16;
      ctx.beginPath();
      ctx.arc(640, 310, pulseR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(640, 310, pulseR + 45, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    const upperSchedule = (channel.scheduleTime || '').toUpperCase();
    const isNovela = upperSchedule.startsWith('NOVELA ') || channel.genre?.toLowerCase().includes('novela');
    const isSerie = upperSchedule.startsWith('SERIE ') || channel.id.startsWith('ser-');
    const isVodMovie =
      !isNovela &&
      !isSerie &&
      (channel.mediaType === 'vod' || channel.id.startsWith('mov-') || channel.id.startsWith('vod-'));

    const statusLabel = isPaused
      ? 'PAUSA'
      : isNovela
        ? 'NOVELA'
        : isSerie
          ? 'SERIE'
          : isVodMovie
            ? 'PELÍCULA'
            : 'EN VIVO';

    // Top-left Live / VOD Bug
    ctx.fillStyle = 'rgba(10, 13, 18, 0.78)';
    ctx.fillRect(48, 38, 244, 42);
    ctx.fillStyle = isPaused ? '#F59E0B' : isNovela || isSerie || isVodMovie ? '#38BDF8' : '#E11D48';
    ctx.beginPath();
    ctx.arc(72, 59, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(statusLabel, 90, 65);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`CH ${channel.channelNumber}`, 188, 64);

    // Top-right Country & Quality Watermark
    ctx.fillStyle = 'rgba(10, 13, 18, 0.78)';
    ctx.fillRect(850, 38, 382, 42);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${countryLabel}  ·  ${activeQuality} (${canvas.width}×${canvas.height})`, 1212, 65);
    ctx.textAlign = 'left';

    // Center Channel Emblem + Program Title
    ctx.fillStyle = channel.accentColor;
    ctx.beginPath();
    ctx.roundRect(584, 210, 112, 112, 22);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 28px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(channel.shortCode, 640, 276);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 38px "Bricolage Grotesque", sans-serif';
    ctx.fillText(channel.name, 640, 380);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(channel.currentProgram, 640, 422);
    ctx.textAlign = 'left';

    // Real-time Audio Spectrum Equalizer Bars
    const barCount = 24;
    const barW = 12;
    const gap = 8;
    const startX = 640 - (barCount * (barW + gap)) / 2;
    for (let i = 0; i < barCount; i++) {
      const raw = freqData[i % freqData.length] || 0;
      const synthetic = isPaused
        ? 6
        : Math.max(10, (raw / 255) * 64 + Math.abs(Math.sin(frame * 0.1 + i * 0.6)) * 28);
      ctx.fillStyle = i % 3 === 0 ? channel.accentColor : 'rgba(248, 250, 252, 0.55)';
      ctx.fillRect(startX + i * (barW + gap), 520 - synthetic, barW, synthetic);
    }

    // Bottom Broadcast Chyron Ticker
    ctx.fillStyle = 'rgba(14, 19, 27, 0.92)';
    ctx.fillRect(0, 628, 1280, 92);
    ctx.fillStyle = channel.accentColor;
    ctx.fillRect(0, 628, 1280, 3);

    const timeStr = new Date().toLocaleTimeString('es-PE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      isNovela || isSerie || isVodMovie ? `TÍTULO: ${channel.name} · ${channel.currentProgram}` : `AHORA: ${channel.currentProgram}`,
      48,
      666
    );

    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      isNovela || isSerie || isVodMovie
        ? `REPARTO / DETALLES: ${channel.nextProgram}  ·  ${channel.scheduleTime}`
        : `A CONTINUACIÓN: ${channel.nextProgram}  ·  ${channel.scheduleTime}`,
      48,
      696
    );

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(timeStr, 1232, 678);
    ctx.textAlign = 'left';
    ctx.restore();

    rafId = window.requestAnimationFrame(drawFrame);
  };

  drawFrame();

  const canvasStream = canvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const wakeAudioContext = () => {
    if (!isMuted && audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
  };
  wakeAudioContext();
  window.addEventListener('pointerdown', wakeAudioContext, { passive: true });
  window.addEventListener('keydown', wakeAudioContext, { passive: true });

  return {
    stream: combinedStream,
    setEq: applyEq,
    setMuted: (muted: boolean) => {
      isMuted = muted;
      masterGain.gain.value = isMuted || isPaused ? 0 : 0.22 * currentGain;
      if (!muted && audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
    },
    setPaused: (paused: boolean) => {
      isPaused = paused;
      masterGain.gain.value = isMuted || isPaused ? 0 : 0.22 * currentGain;
    },
    setQuality: (nextQuality: QualityTier) => {
      activeQuality = nextQuality;
      const dims = QUALITY_DIMENSIONS[nextQuality] || QUALITY_DIMENSIONS.HD;
      if (canvas.width !== dims.width || canvas.height !== dims.height) {
        canvas.width = dims.width;
        canvas.height = dims.height;
      }
    },
    getResolution: () => ({ width: canvas.width, height: canvas.height }),
    destroy: () => {
      window.removeEventListener('pointerdown', wakeAudioContext);
      window.removeEventListener('keydown', wakeAudioContext);
      window.cancelAnimationFrame(rafId);
      window.clearInterval(chordTimer);
      try {
        osc1.stop();
        osc2.stop();
        osc3.stop();
      } catch {
        // already stopped
      }
      combinedStream.getTracks().forEach((t) => t.stop());
      void audioCtx.close().catch(() => {});
    },
  };
}
