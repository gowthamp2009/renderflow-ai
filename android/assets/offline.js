/* RenderFlow AI - Offline mode renderer (runs entirely inside the phone WebView).
 *
 * Pipeline:
 *   script lines -> phone TextToSpeech (native bridge) -> WAV -> PCM timeline mix (+ synthesized music bed)
 *   -> AAC/Opus via WebCodecs AudioEncoder
 *   -> animated 9:16 canvas (gradient scene, kinetic captions, progress bar)
 *   -> H.264 via WebCodecs VideoEncoder
 *   -> MP4 via vendored mp4-muxer (MIT, https://github.com/Vanilagy/mp4-muxer)
 *   -> saved to Downloads/RenderFlow/ through the native bridge (MediaStore).
 *
 * No PC, no server, no network.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var native = window.RenderFlowNative || null;
  var MOCK = !native || /[?&]mock=1/.test(location.search);

  var SR = 48000;
  var FPS = 30;
  var LEAD = 0.5;
  var GAP = 0.32;
  var TAIL = 1.4;
  var MAX_LINES = 60;
  var MAX_CHARS = 4000;
  var MAX_DURATION = 180;

  var FONT = 'Inter, "Segoe UI", Roboto, "Noto Sans", system-ui, -apple-system, sans-serif';

  var THEMES = {
    sunset: { name: 'Sunset', bg0: '#1b0a2e', bg1: '#3a0f4f', bg2: '#12061d', glowA: '255,110,60', glowB: '255,209,102', accent: '#ffb347', card: 'rgba(10,6,20,.60)', chords: [[48, 52, 55], [45, 48, 52], [41, 45, 48], [43, 47, 50]] },
    midnight: { name: 'Midnight', bg0: '#050a1c', bg1: '#0f2557', bg2: '#040713', glowA: '56,189,248', glowB: '129,140,248', accent: '#7dd3fc', card: 'rgba(4,9,22,.62)', chords: [[45, 48, 52], [41, 45, 48], [43, 47, 50], [40, 43, 47]] },
    forest: { name: 'Forest', bg0: '#03140f', bg1: '#0b3b2e', bg2: '#02100c', glowA: '52,211,153', glowB: '163,230,53', accent: '#bef264', card: 'rgba(3,15,12,.62)', chords: [[50, 54, 57], [47, 50, 54], [43, 47, 50], [45, 49, 52]] },
    crimson: { name: 'Crimson', bg0: '#180308', bg1: '#4a0a1a', bg2: '#0e0206', glowA: '244,63,94', glowB: '251,146,60', accent: '#fb7185', card: 'rgba(16,3,7,.62)', chords: [[40, 43, 47], [36, 40, 43], [43, 47, 50], [38, 42, 45]] },
    mono: { name: 'Mono', bg0: '#0a0c10', bg1: '#1b212b', bg2: '#06080b', glowA: '148,163,184', glowB: '226,232,240', accent: '#f8fafc', card: 'rgba(6,8,12,.68)', chords: [[45, 52, 57], [41, 48, 53], [43, 50, 55], [38, 45, 50]] }
  };

  var state = {
    running: false,
    cancelled: false,
    lastBytes: null,
    lastPreviewUrl: null,
    result: null,
    error: ''
  };

  window.__rfState = 'idle';
  window.__rfError = '';

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function fail(msg) {
    throw new Error(msg);
  }

  /* ------------------------------------------------------------------ WAV / PCM */

  function decodeWav(arrayBuffer) {
    var dv = new DataView(arrayBuffer);
    if (dv.byteLength < 44 || dv.getUint32(0, false) !== 0x52494646) fail('Text-to-speech did not return a WAV file');
    var off = 12;
    var fmt = null;
    var dataOff = -1;
    var dataLen = 0;
    var len = dv.byteLength;
    while (off + 8 <= len) {
      var id = dv.getUint32(off, false);
      var size = dv.getUint32(off + 4, true);
      var body = off + 8;
      if (id === 0x666d7420) {
        var format = dv.getUint16(body, true);
        var channels = dv.getUint16(body + 2, true);
        var sampleRate = dv.getUint32(body + 4, true);
        var bits = dv.getUint16(body + 14, true);
        if (format === 0xfffe && size >= 40) format = dv.getUint16(body + 24, true);
        fmt = { format: format, channels: channels, sampleRate: sampleRate, bits: bits };
      } else if (id === 0x64617461 && dataOff < 0) {
        dataOff = body;
        var avail = len - body;
        dataLen = (size > 0 && size <= avail) ? size : avail;
      }
      off = body + size + (size & 1);
      if (fmt && dataOff >= 0) break;
    }
    if (!fmt || dataOff < 0 || !fmt.channels || !fmt.sampleRate) fail('Text-to-speech WAV has no audio data');
    var bytesPer = Math.max(1, fmt.bits >> 3);
    var frameBytes = bytesPer * fmt.channels;
    var frames = Math.floor(dataLen / frameBytes);
    var mono = new Float32Array(frames);
    var fmtTag = fmt.format;
    if (fmtTag !== 1 && fmtTag !== 3) fail('Unsupported text-to-speech audio format (' + fmtTag + ')');
    for (var i = 0; i < frames; i++) {
      var sum = 0;
      for (var c = 0; c < fmt.channels; c++) {
        var p = dataOff + i * frameBytes + c * bytesPer;
        var v = 0;
        if (fmtTag === 3 && fmt.bits === 32) {
          v = dv.getFloat32(p, true);
        } else if (fmtTag === 1) {
          if (fmt.bits === 16) v = dv.getInt16(p, true) / 32768;
          else if (fmt.bits === 8) v = (dv.getUint8(p) - 128) / 128;
          else if (fmt.bits === 24) {
            var s24 = dv.getUint8(p) | (dv.getUint8(p + 1) << 8) | (dv.getInt8(p + 2) << 16);
            v = s24 / 8388608;
          } else if (fmt.bits === 32) v = dv.getInt32(p, true) / 2147483648;
          else fail('Unsupported PCM bit depth ' + fmt.bits);
        }
        sum += v;
      }
      mono[i] = sum / fmt.channels;
    }
    return { rate: fmt.sampleRate, samples: mono };
  }

  function trimSilence(x, rate) {
    var th = 0.006;
    var a = 0;
    var b = x.length - 1;
    while (a < x.length && Math.abs(x[a]) < th) a++;
    while (b > a && Math.abs(x[b]) < th) b--;
    if (a >= b) return new Float32Array(Math.round(0.02 * rate));
    var pad = Math.round(0.035 * rate);
    var s = Math.max(0, a - pad);
    var e = Math.min(x.length, b + pad + 1);
    return x.subarray(s, e);
  }

  function resampleTo48(x, rate) {
    if (rate === SR) return x;
    var ratio = rate / SR;
    var n = Math.max(1, Math.round(x.length / ratio));
    var out = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var pos = i * ratio;
      var i0 = Math.floor(pos);
      var frac = pos - i0;
      var a = i0 < x.length ? x[i0] : 0;
      var b = i0 + 1 < x.length ? x[i0 + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function edgeFade(x) {
    var out = new Float32Array(x);
    var f = Math.min(Math.round(0.008 * SR), Math.floor(out.length / 2));
    for (var i = 0; i < f; i++) {
      var g = i / f;
      out[i] *= g;
      out[out.length - 1 - i] *= g;
    }
    return out;
  }

  /* ------------------------------------------------------------------ TTS bridge */

  var ttsSeq = 0;
  var ttsWaiters = {};

  window.__rfTtsChunk = function (reqId, seq, b64) {
    var w = ttsWaiters[reqId];
    if (!w) return;
    w.chunks[seq] = b64;
  };

  window.__rfTtsDone = function (reqId, err) {
    var w = ttsWaiters[reqId];
    if (!w) return;
    delete ttsWaiters[reqId];
    if (err) { w.reject(new Error(String(err))); return; }
    try {
      var b64 = w.chunks.join('');
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      w.resolve(bytes.buffer);
    } catch (e) {
      w.reject(e);
    }
  };

  function nativeTts(text, rate) {
    return new Promise(function (resolve, reject) {
      var id = 'tts' + (++ttsSeq) + '_' + Date.now();
      ttsWaiters[id] = { chunks: [], resolve: resolve, reject: reject };
      try {
        native.ttsSpeak(id, text, rate);
      } catch (e) {
        delete ttsWaiters[id];
        reject(e);
      }
    });
  }

  /* Used only when the page is opened outside the Android app (browser preview / automated test):
     there is no phone TTS engine, so generate soft "speech-like" tones instead of silence. */
  function mockSynth(text, rate) {
    var words = text.split(/\s+/).filter(Boolean);
    var dur = (0.34 + words.length * 0.24) / (rate || 1);
    var n = Math.max(1, Math.round(dur * SR));
    var out = new Float32Array(n);
    var per = n / Math.max(1, words.length);
    for (var w = 0; w < words.length; w++) {
      var s = Math.floor(w * per);
      var e = Math.floor((w + 1) * per);
      var f0 = 190 + 46 * Math.sin(w * 1.7 + 0.6);
      for (var i = s; i < e; i++) {
        var u = (i - s) / Math.max(1, e - s);
        var tt = i / SR;
        var env = Math.sin(Math.PI * Math.min(1, u)) * Math.min(1, (1 - u) * 14);
        out[i] = 0.2 * env * (Math.sin(2 * Math.PI * f0 * tt) + 0.35 * Math.sin(2 * Math.PI * f0 * 2 * tt));
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ timeline */

  function buildTimeline(voiceLines) {
    var t = LEAD;
    var lines = [];
    for (var i = 0; i < voiceLines.length; i++) {
      var s = voiceLines[i].samples;
      var dur = s.length / SR;
      var start = t;
      var end = start + dur;
      lines.push({ index: i, text: voiceLines[i].text, samples: s, start: start, end: end });
      t = end + GAP;
    }
    var total = t - GAP + TAIL;
    if (lines.length) total = Math.max(total, lines[lines.length - 1].end + TAIL);
    return { lines: lines, total: total };
  }

  function buildChunks(tl) {
    var chunks = [];
    for (var li = 0; li < tl.lines.length; li++) {
      var ln = tl.lines[li];
      var words = ln.text.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      var weights = words.map(function (w) {
        var c = w.replace(/[^\p{L}\p{N}]/gu, '').length;
        return Math.max(1, c) + 1.3;
      });
      var sum = weights.reduce(function (a, b) { return a + b; }, 0);
      var t = ln.start;
      var ws = [];
      for (var i = 0; i < words.length; i++) {
        var d = (ln.end - ln.start) * weights[i] / sum;
        ws.push({ text: words[i], start: t, end: t + d });
        t += d;
      }
      var groups = [];
      var cur = [];
      var curChars = 0;
      for (i = 0; i < ws.length; i++) {
        var wl = ws[i].text.length;
        if (cur.length && (cur.length >= 4 || curChars + wl > 22)) {
          groups.push(cur);
          cur = [];
          curChars = 0;
        }
        cur.push(ws[i]);
        curChars += wl + 1;
      }
      if (cur.length) groups.push(cur);
      var hold = Math.min(GAP * 0.85, 0.3);
      for (var g = 0; g < groups.length; g++) {
        var gw = groups[g];
        var last = g === groups.length - 1;
        var cs = gw[0].start;
        var ce = last ? Math.min(tl.total, ln.end + hold) : groups[g + 1][0].start;
        chunks.push({
          words: gw,
          start: cs,
          end: ce,
          lineIndex: li,
          lineCount: tl.lines.length
        });
      }
    }
    return chunks;
  }

  function chunkAt(chunks, t) {
    var lo = 0;
    var hi = chunks.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var c = chunks[mid];
      if (t >= c.start && t < c.end) return mid;
      if (t < c.start) hi = mid - 1;
      else lo = mid + 1;
    }
    return -1;
  }

  /* ------------------------------------------------------------------ soundtrack */

  function softClip(x) {
    if (x > 0.92) return 0.92 + 0.08 * Math.tanh((x - 0.92) / 0.08);
    if (x < -0.92) return -0.92 - 0.08 * Math.tanh((-x - 0.92) / 0.08);
    return x;
  }

  function smoothstep01(v) {
    if (v <= 0) return 0;
    if (v >= 1) return 1;
    return v * v * (3 - 2 * v);
  }

  function midiHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function addMusic(L, R, total, theme) {
    var chords = theme.chords || THEMES.sunset.chords;
    var chordDur = 3.0;
    var fade = 0.85;
    var nChords = Math.ceil(total / SR / chordDur) + 1;
    var c, vi, i, s0, s1;
    // Pad: slow sine chords crossfading into each other.
    for (c = 0; c < nChords; c++) {
      var chord = chords[c % chords.length];
      var t0 = c * chordDur;
      s0 = Math.round(t0 * SR);
      s1 = Math.min(total, Math.round((t0 + chordDur + fade) * SR));
      if (s0 >= total) break;
      for (vi = 0; vi < chord.length; vi++) {
        var f = midiHz(chord[vi]);
        var amp = 0.034 / (1 + vi * 0.22);
        var pan = 0.5 + (vi - 1) * 0.3;
        var ph = 0;
        var phR = 0;
        var inc = 2 * Math.PI * f / SR;
        for (i = s0; i < s1; i++) {
          var tt = (i - s0) / SR;
          var up = smoothstep01(tt / fade);
          var dn = tt > chordDur ? smoothstep01(1 - (tt - chordDur) / fade) : 1;
          var env = up * dn;
          if (env <= 0) { ph += inc; phR += inc * 1.0035; continue; }
          ph += inc;
          phR += inc * 1.0035;
          var sl = Math.sin(ph) + 0.26 * Math.sin(ph * 2) + 0.1 * Math.sin(ph * 3);
          var sr = Math.sin(phR) + 0.26 * Math.sin(phR * 2) + 0.1 * Math.sin(phR * 3);
          L[i] += sl * amp * env * (1.25 - pan);
          R[i] += sr * amp * env * (0.25 + pan);
        }
      }
    }
    // Sparse arpeggio plucks.
    var step = 0.375;
    var stepN = Math.round(step * SR);
    var steps = Math.floor(total / stepN);
    for (var st = 0; st < steps; st++) {
      var ch = chords[Math.floor(st * step / chordDur) % chords.length];
      var note = ch[(st * 3 + Math.floor(st / 4)) % ch.length] + 12;
      var f2 = midiHz(note);
      var start = st * stepN;
      var len = Math.round(0.6 * SR);
      var end = Math.min(total, start + len);
      var p = 0.25 + 0.5 * (((st * 37) % 10) / 10);
      var acc = 0.036 * (st % 4 === 0 ? 1 : 0.62);
      var phase = 0;
      var pinc = 2 * Math.PI * f2 / SR;
      for (i = start; i < end; i++) {
        var t2 = (i - start) / SR;
        var e2 = Math.exp(-t2 * 7.5) * Math.min(1, t2 / 0.006);
        phase += pinc;
        var smp = (Math.sin(phase) + 0.3 * Math.sin(phase * 2)) * e2 * acc;
        L[i] += smp * (1.1 - p);
        R[i] += smp * p;
      }
    }
  }

  function mixSoundtrack(tl, theme, musicOn, isCancelled) {
    var total = Math.ceil(tl.total * SR);
    var L = new Float32Array(total);
    var R = new Float32Array(total);
    var li, i;
    for (li = 0; li < tl.lines.length; li++) {
      var ln = tl.lines[li];
      var s0 = Math.round(ln.start * SR);
      var src = ln.samples;
      var n = Math.min(src.length, total - s0);
      for (i = 0; i < n; i++) {
        var v = src[i] * 0.94;
        L[s0 + i] += v;
        R[s0 + i] += v;
      }
    }
    if (musicOn) addMusic(L, R, total, theme);
    var fadeIn = Math.round(0.03 * SR);
    var fadeOut = Math.round(1.1 * SR);
    for (i = 0; i < total; i++) {
      if ((i & 0xffff) === 0 && isCancelled && isCancelled()) return null;
      var l = softClip(L[i]);
      var r = softClip(R[i]);
      var g = 1;
      if (i < fadeIn) g = i / fadeIn;
      if (i > total - fadeOut) g *= Math.max(0, (total - i) / fadeOut);
      L[i] = l * g;
      R[i] = r * g;
    }
    return { L: L, R: R };
  }

  /* ------------------------------------------------------------------ encoders */

  async function pickVideoCodec(W, H, bitrate) {
    if (typeof VideoEncoder === 'undefined') return null;
    var list = H >= 1900
      ? ['avc1.640028', 'avc1.4d0028', 'avc1.42002a', 'avc1.640033', 'avc1.64001f']
      : ['avc1.64001f', 'avc1.4d001f', 'avc1.42001f', 'avc1.640028'];
    for (var i = 0; i < list.length; i++) {
      try {
        var r = await VideoEncoder.isConfigSupported({
          codec: list[i],
          width: W,
          height: H,
          bitrate: bitrate,
          framerate: FPS,
          avc: { format: 'avc' }
        });
        if (r && r.supported) return { codec: list[i], config: r.config || null };
      } catch (e) { /* try the next profile */ }
    }
    return null;
  }

  async function pickAudioCodec() {
    if (typeof AudioEncoder === 'undefined') return null;
    var list = ['mp4a.40.2', 'opus'];
    for (var i = 0; i < list.length; i++) {
      try {
        var r = await AudioEncoder.isConfigSupported({ codec: list[i], sampleRate: SR, numberOfChannels: 2, bitrate: 128000 });
        if (r && r.supported) return list[i];
      } catch (e) { /* try the next codec */ }
    }
    return null;
  }

  async function encodeAudio(L, R, codec, st) {
    var chunks = [];
    var metas = [];
    var fatal = null;
    var enc = new AudioEncoder({
      output: function (chunk, meta) { chunks.push(chunk); metas.push(meta || null); },
      error: function (e) { fatal = e; }
    });
    enc.configure({ codec: codec, sampleRate: SR, numberOfChannels: 2, bitrate: 128000 });
    var CH = 1024;
    for (var i = 0; i < L.length; i += CH) {
      if (st.cancelled) { try { enc.close(); } catch (e) {} return null; }
      if (fatal) throw fatal;
      var n = Math.min(CH, L.length - i);
      var planar = new Float32Array(2 * n);
      planar.set(L.subarray(i, i + n), 0);
      planar.set(R.subarray(i, i + n), n);
      var ad = new AudioData({
        format: 'f32-planar',
        sampleRate: SR,
        numberOfFrames: n,
        numberOfChannels: 2,
        timestamp: Math.round(i * 1e6 / SR),
        data: planar
      });
      enc.encode(ad);
      ad.close();
      while (enc.encodeQueueSize > 8) {
        if (fatal) throw fatal;
        await sleep(2);
      }
    }
    await enc.flush();
    if (fatal) throw fatal;
    enc.close();
    return { chunks: chunks, metas: metas };
  }

  function hash(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  function easeOut(t) {
    var u = 1 - Math.max(0, Math.min(1, t));
    return 1 - u * u * u;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function fmtTime(sec) {
    var s = Math.max(0, Math.floor(sec));
    return Math.floor(s / 60) + ':' + pad2(s % 60);
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* ------------------------------------------------------------------ caption layout + painter */

  var measureCtx = null;
  function getMeasure() {
    if (!measureCtx) {
      var c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      measureCtx = c.getContext('2d');
    }
    return measureCtx;
  }

  function layoutChunk(chunk, W, k) {
    var mc = getMeasure();
    var maxW = W - 150 * k;
    var fontPx = Math.round(74 * k);
    var lines = null;
    var widest = 0;
    for (var tries = 0; tries < 8; tries++) {
      mc.font = '900 ' + fontPx + 'px ' + FONT;
      lines = [[]];
      var cur = lines[0];
      var curW = 0;
      var space = mc.measureText(' ').width;
      for (var i = 0; i < chunk.words.length; i++) {
        var w = chunk.words[i];
        var wd = mc.measureText(w.text).width;
        if (cur.length && curW + space + wd > maxW) {
          cur = [];
          lines.push(cur);
          curW = 0;
        }
        var x = cur.length ? curW + space : 0;
        cur.push({ word: w, w: wd, x: x });
        curW = x + wd;
      }
      widest = 0;
      for (var li = 0; li < lines.length; li++) {
        var last = lines[li][lines[li].length - 1];
        widest = Math.max(widest, last.x + last.w);
      }
      if (widest <= maxW || fontPx <= Math.round(34 * k)) break;
      fontPx = Math.round(fontPx * 0.86);
    }
    var lineH = Math.round(fontPx * 1.16);
    return {
      fontPx: fontPx,
      font: '900 ' + fontPx + 'px ' + FONT,
      lines: lines,
      widest: widest,
      lineH: lineH,
      height: lines.length * lineH
    };
  }

  function Painter(W, H, theme, tl, chunks) {
    this.W = W;
    this.H = H;
    this.k = W / 720;
    this.th = theme;
    this.tl = tl;
    this.chunks = chunks;
    this.layouts = chunks.map(function (c) { return layoutChunk(c, W, W / 720); });
    this.bgGrad = null;
    this.vignette = null;
  }

  Painter.prototype.glow = function (ctx, cx, cy, r, rgb, a) {
    var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  };

  Painter.prototype.draw = function (ctx, t, dur) {
    var W = this.W;
    var H = this.H;
    var k = this.k;
    var th = this.th;
    var tl = this.tl;
    var chunks = this.chunks;
    var i, li;

    if (!this.bgGrad) {
      var g = ctx.createLinearGradient(W * 0.1, 0, W * 0.9, H);
      g.addColorStop(0, th.bg0);
      g.addColorStop(0.55, th.bg1);
      g.addColorStop(1, th.bg2);
      this.bgGrad = g;
    }
    ctx.fillStyle = this.bgGrad;
    ctx.fillRect(0, 0, W, H);

    this.glow(ctx, W * (0.5 + 0.34 * Math.sin(t * 0.42 + 0.4)), H * (0.34 + 0.16 * Math.cos(t * 0.33)), W * 0.98, th.glowA, 0.36);
    this.glow(ctx, W * (0.5 + 0.36 * Math.cos(t * 0.29 + 1.2)), H * (0.7 + 0.14 * Math.sin(t * 0.37 + 2.1)), W * 0.88, th.glowB, 0.24);

    // drifting diagonal lines
    ctx.save();
    ctx.globalAlpha = 0.045;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1, 1.2 * k);
    var step = 54 * k;
    var off = (t * 16 * k) % step;
    ctx.beginPath();
    for (var x = -H * 0.4 - step + off; x < W + step; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + H * 0.36, H);
    }
    ctx.stroke();
    ctx.restore();

    // floating particles
    ctx.fillStyle = '#ffffff';
    for (i = 0; i < 42; i++) {
      var r1 = hash(i * 3 + 1);
      var r2 = hash(i * 3 + 2);
      var r3 = hash(i * 3 + 3);
      var yy = (((r2 - t * (0.014 + r3 * 0.035)) % 1) + 1) % 1;
      var xx = r1 + 0.035 * Math.sin(t * 0.55 + i * 1.3);
      var tw = 0.5 + 0.5 * Math.sin(t * (0.9 + r3 * 1.8) + i * 2.7);
      ctx.globalAlpha = 0.08 + 0.3 * tw;
      ctx.beginPath();
      ctx.arc(xx * W, yy * H, (1.4 + r3 * 3.6) * k, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    var chunkIdx = chunkAt(chunks, t);
    var lineIdx = chunkIdx >= 0 ? chunks[chunkIdx].lineIndex : -1;
    if (lineIdx < 0) {
      for (i = 0; i < tl.lines.length; i++) {
        if (t >= tl.lines[i].start && t <= tl.lines[i].end) { lineIdx = i; break; }
      }
    }

    if (lineIdx >= 0) {
      var ln = tl.lines[lineIdx];
      var age = t - ln.start;
      if (age >= 0 && age < 0.8) {
        var p = age / 0.8;
        var rad = (0.12 + 0.85 * easeOut(p)) * W;
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.38;
        ctx.strokeStyle = th.accent;
        ctx.lineWidth = (5 - 3 * p) * k;
        ctx.beginPath();
        ctx.arc(W / 2, H * 0.44, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (age >= 0 && age < 0.45) {
        ctx.fillStyle = 'rgba(255,255,255,' + (0.1 * (1 - age / 0.45)).toFixed(3) + ')';
        ctx.fillRect(0, 0, W, H);
      }
    }

    if (!this.vignette) {
      var vg = ctx.createRadialGradient(W / 2, H * 0.46, W * 0.34, W / 2, H * 0.46, H * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,.5)');
      this.vignette = vg;
    }
    ctx.fillStyle = this.vignette;
    ctx.fillRect(0, 0, W, H);

    var lastLine = tl.lines[tl.lines.length - 1];
    var endCardStart = lastLine.end + 0.45;

    if (t < endCardStart && chunkIdx >= 0) {
      var ch = chunks[chunkIdx];
      var lay = this.layouts[chunkIdx];
      var alpha = 1;
      if (t < ch.start + 0.09) alpha = Math.max(0, (t - ch.start) / 0.09);
      else if (t > ch.end - 0.1) alpha = Math.max(0, (ch.end - t) / 0.1);
      if (alpha > 0.001) {
        var cage = t - ch.start;
        var pop = 1 + 0.09 * (1 - easeOut(Math.min(1, cage / 0.24)));
        var cy = H * 0.44 + (1 - easeOut(Math.min(1, cage / 0.2))) * 14 * k;
        var padX = 34 * k;
        var padY = 30 * k;
        var bw = lay.widest + padX * 2;
        var bh = lay.height + padY * 2;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(W / 2, cy);
        ctx.scale(pop, pop);
        ctx.shadowColor = 'rgba(0,0,0,.55)';
        ctx.shadowBlur = 34 * k;
        ctx.shadowOffsetY = 12 * k;
        ctx.fillStyle = th.card;
        roundRect(ctx, -bw / 2, -bh / 2, bw, bh, 30 * k);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.strokeStyle = 'rgba(255,255,255,.12)';
        ctx.lineWidth = 1.5 * k;
        roundRect(ctx, -bw / 2, -bh / 2, bw, bh, 30 * k);
        ctx.stroke();
        ctx.fillStyle = th.accent;
        roundRect(ctx, -bw / 2, -bh / 2 + 22 * k, 5 * k, bh - 44 * k, 2.5 * k);
        ctx.fill();

        ctx.font = lay.font;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        var topY = -bh / 2 + padY + lay.lineH / 2;
        for (li = 0; li < lay.lines.length; li++) {
          var row = lay.lines[li];
          var baseY = topY + li * lay.lineH;
          for (var ci = 0; ci < row.length; ci++) {
            var cell = row[ci];
            var w = cell.word;
            var active = t >= w.start && t < w.end;
            var passed = t >= w.end;
            var wx = -lay.widest / 2 + cell.x;
            if (active) {
              ctx.save();
              ctx.translate(wx + cell.w / 2, baseY);
              ctx.scale(1.07, 1.07);
              ctx.shadowColor = th.accent;
              ctx.shadowBlur = 22 * k;
              ctx.fillStyle = th.accent;
              ctx.fillText(w.text, -cell.w / 2, 0);
              ctx.restore();
            } else {
              ctx.shadowColor = 'rgba(0,0,0,.45)';
              ctx.shadowBlur = 10 * k;
              ctx.shadowOffsetY = 2.5 * k;
              ctx.fillStyle = passed ? 'rgba(255,255,255,.72)' : 'rgba(255,255,255,.97)';
              ctx.fillText(w.text, wx, baseY);
              ctx.shadowColor = 'transparent';
              ctx.shadowBlur = 0;
              ctx.shadowOffsetY = 0;
            }
          }
        }
        ctx.restore();
      }
    } else if (t >= endCardStart) {
      var eage = t - endCardStart;
      var ea = easeOut(Math.min(1, eage / 0.35));
      ctx.save();
      ctx.globalAlpha = ea;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var ey = H * 0.44 + (1 - ea) * 18 * k;
      var s = 76 * k;
      ctx.fillStyle = th.accent;
      roundRect(ctx, W / 2 - s / 2, ey - s - 40 * k, s, s, 20 * k);
      ctx.fill();
      ctx.fillStyle = '#06070a';
      ctx.beginPath();
      ctx.moveTo(W / 2 - s * 0.2, ey - s - 40 * k + s * 0.28);
      ctx.lineTo(W / 2 + s * 0.26, ey - s - 40 * k + s * 0.5);
      ctx.lineTo(W / 2 - s * 0.2, ey - s - 40 * k + s * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.font = '900 ' + Math.round(52 * k) + 'px ' + FONT;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Made on your phone', W / 2, ey + 12 * k);
      ctx.font = '800 ' + Math.round(24 * k) + 'px ' + FONT;
      ctx.fillStyle = th.accent;
      ctx.fillText('RenderFlow AI \u00b7 Offline mode', W / 2, ey + 76 * k);
      ctx.font = '600 ' + Math.round(16 * k) + 'px ' + FONT;
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillText('Phone narration \u00b7 captions \u00b7 music bed', W / 2, ey + 120 * k);
      ctx.restore();
    }

    // top brand bar
    ctx.save();
    var logoS = 26 * k;
    var lx = 46 * k;
    var ly = 46 * k;
    ctx.fillStyle = th.accent;
    roundRect(ctx, lx, ly, logoS, logoS, 8 * k);
    ctx.fill();
    ctx.fillStyle = 'rgba(6,7,10,.9)';
    ctx.beginPath();
    ctx.moveTo(lx + logoS * 0.38, ly + logoS * 0.27);
    ctx.lineTo(lx + logoS * 0.74, ly + logoS * 0.5);
    ctx.lineTo(lx + logoS * 0.38, ly + logoS * 0.73);
    ctx.closePath();
    ctx.fill();
    ctx.font = '800 ' + Math.round(15 * k) + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    ctx.fillText('RENDERFLOW AI', lx + logoS + 12 * k, ly + logoS / 2 + 0.5 * k);
    ctx.textAlign = 'right';
    ctx.font = '800 ' + Math.round(11.5 * k) + 'px ' + FONT;
    ctx.fillStyle = th.accent;
    ctx.fillText('OFFLINE \u00b7 9:16', W - 46 * k, ly + logoS / 2 + 0.5 * k);
    ctx.restore();

    // line counter + mini progress
    if (lineIdx >= 0) {
      var txt = pad2(lineIdx + 1) + ' / ' + pad2(tl.lines.length);
      ctx.save();
      ctx.font = '800 ' + Math.round(13 * k) + 'px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillText(txt, W / 2, 128 * k);
      var wBar = 64 * k;
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      roundRect(ctx, W / 2 - wBar / 2, 148 * k, wBar, 3.5 * k, 2 * k);
      ctx.fill();
      ctx.fillStyle = th.accent;
      roundRect(ctx, W / 2 - wBar / 2, 148 * k, Math.max(3.5 * k, wBar * ((lineIdx + 1) / tl.lines.length)), 3.5 * k, 2 * k);
      ctx.fill();
      ctx.restore();
    }

    // bottom progress bar + times
    var barX = 46 * k;
    var barW = W - 92 * k;
    var barY = H - 70 * k;
    var barH = 8 * k;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    roundRect(ctx, barX, barY, barW, barH, barH / 2);
    ctx.fill();
    var fw = Math.max(barH, barW * Math.max(0, Math.min(1, t / dur)));
    ctx.fillStyle = th.accent;
    ctx.shadowColor = th.accent;
    ctx.shadowBlur = 14 * k;
    roundRect(ctx, barX, barY, fw, barH, barH / 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc(barX + fw, barY + barH / 2, 6.5 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 ' + Math.round(14 * k) + 'px ' + FONT;
    ctx.fillStyle = 'rgba(255,255,255,.65)';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(fmtTime(t), barX, barY - 14 * k);
    ctx.textAlign = 'right';
    ctx.fillText(fmtTime(dur), barX + barW, barY - 14 * k);
    ctx.restore();
  };

  /* ------------------------------------------------------------------ video encoding */

  async function encodeVideo(ctx, painter, W, H, dur, codecConfig, onProgress, st) {
    var totalFrames = Math.max(1, Math.round(dur * FPS));
    var chunks = [];
    var metas = [];
    var fatal = null;
    var enc = new VideoEncoder({
      output: function (chunk, meta) { chunks.push(chunk); metas.push(meta || null); },
      error: function (e) { fatal = e; }
    });
    enc.configure(codecConfig);
    for (var i = 0; i < totalFrames; i++) {
      if (st.cancelled) { try { enc.close(); } catch (e) {} return null; }
      if (fatal) throw fatal;
      painter.draw(ctx, i / FPS, dur);
      var frame = new VideoFrame(ctx.canvas, {
        timestamp: Math.round(i * 1e6 / FPS),
        duration: Math.round(1e6 / FPS)
      });
      enc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      while (enc.encodeQueueSize > 5) {
        if (fatal) throw fatal;
        if (st.cancelled) { try { enc.close(); } catch (e) {} return null; }
        await sleep(3);
      }
      if (i % 5 === 0) {
        onProgress(i / totalFrames);
        await sleep(0);
      }
    }
    await enc.flush();
    if (fatal) throw fatal;
    enc.close();
    return { chunks: chunks, metas: metas };
  }

  /* ------------------------------------------------------------------ full render */

  async function renderAll(opts, onProgress, st) {
    var theme = THEMES[opts.themeKey] || THEMES.sunset;
    var n = opts.lines.length;
    var voiceLines = [];
    for (var i = 0; i < n; i++) {
      if (st.cancelled) return null;
      onProgress(0.02 + 0.28 * (i / n), 'Synthesizing narration ' + (i + 1) + ' / ' + n);
      var samples;
      if (MOCK) {
        await sleep(20);
        samples = mockSynth(opts.lines[i], opts.rate);
      } else {
        var bytes = await nativeTts(opts.lines[i], opts.rate);
        if (st.cancelled) return null;
        var wav = decodeWav(bytes);
        samples = edgeFade(resampleTo48(trimSilence(wav.samples, wav.rate), wav.rate));
      }
      if (!samples.length) samples = new Float32Array(Math.round(0.02 * SR));
      voiceLines.push({ text: opts.lines[i], samples: samples });
    }

    var tl = buildTimeline(voiceLines);
    if (tl.total > MAX_DURATION) fail('Narration is ' + Math.round(tl.total) + ' s long. Offline rendering supports up to ' + MAX_DURATION + ' s - shorten the script.');
    var chunks = buildChunks(tl);
    if (!chunks.length) fail('Nothing to caption.');

    if (st.cancelled) return null;
    onProgress(0.32, 'Mixing narration + music bed');
    await sleep(0);
    var mix = mixSoundtrack(tl, theme, opts.music, function () { return st.cancelled; });
    if (!mix || st.cancelled) return null;

    var audioCodec = await pickAudioCodec();
    if (!audioCodec) fail('No audio encoder (AAC/Opus) is available in this WebView.');
    onProgress(0.36, 'Encoding audio (' + (audioCodec === 'opus' ? 'Opus' : 'AAC') + ')');
    await sleep(0);
    var audioRes = await encodeAudio(mix.L, mix.R, audioCodec, st);
    if (!audioRes || st.cancelled) return null;

    var pick = await pickVideoCodec(opts.W, opts.H, opts.bitrate);
    if (!pick) fail('This device cannot encode H.264 video with WebCodecs (H.264 encoder unavailable).');
    var canvas = document.createElement('canvas');
    canvas.width = opts.W;
    canvas.height = opts.H;
    var ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) fail('Could not create a 2D canvas.');
    var painter = new Painter(opts.W, opts.H, theme, tl, chunks);
    var vid = await encodeVideo(ctx, painter, opts.W, opts.H, tl.total, {
      codec: pick.codec,
      width: opts.W,
      height: opts.H,
      bitrate: opts.bitrate,
      framerate: FPS,
      avc: { format: 'avc' }
    }, function (p) {
      onProgress(0.44 + 0.46 * p, 'Rendering video frames ' + Math.round(p * 100) + '%');
    }, st);
    if (!vid || st.cancelled) return null;

    onProgress(0.92, 'Packing MP4');
    await sleep(0);
    var target = new window.Mp4Muxer.ArrayBufferTarget();
    var muxer = new window.Mp4Muxer.Muxer({
      target: target,
      video: { codec: 'avc', width: opts.W, height: opts.H, frameRate: FPS },
      audio: { codec: audioCodec === 'opus' ? 'opus' : 'aac', numberOfChannels: 2, sampleRate: SR },
      fastStart: 'in-memory'
    });
    var all = [];
    var i2;
    for (i2 = 0; i2 < audioRes.chunks.length; i2++) all.push({ kind: 0, chunk: audioRes.chunks[i2], meta: audioRes.metas[i2], ts: audioRes.chunks[i2].timestamp });
    for (i2 = 0; i2 < vid.chunks.length; i2++) all.push({ kind: 1, chunk: vid.chunks[i2], meta: vid.metas[i2], ts: vid.chunks[i2].timestamp });
    all.sort(function (a, b) { return a.ts - b.ts || a.kind - b.kind; });
    for (i2 = 0; i2 < all.length; i2++) {
      var it = all[i2];
      if (it.kind === 0) muxer.addAudioChunk(it.chunk, it.meta || undefined);
      else muxer.addVideoChunk(it.chunk, it.meta || undefined);
    }
    muxer.finalize();
    return {
      bytes: new Uint8Array(target.buffer),
      duration: tl.total,
      width: opts.W,
      height: opts.H,
      lines: tl.lines.length,
      audioCodec: audioCodec
    };
  }

  /* ------------------------------------------------------------------ saving */

  function binString(u8, start, end) {
    var s = '';
    for (var i = start; i < end; i += 0x8000) {
      s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(end, i + 0x8000)));
    }
    return s;
  }

  function stampName() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  async function saveBuffer(bytes, name, onSaveProgress) {
    if (native && native.offlineBegin && !MOCK) {
      var r = native.offlineBegin(name);
      if (r !== 'OK') fail(String(r || 'Could not start saving the video'));
      var CHUNK = 192 * 1024;
      var totalChunks = Math.ceil(bytes.length / CHUNK);
      for (var off = 0, ci = 0; off < bytes.length; off += CHUNK, ci++) {
        var end = Math.min(bytes.length, off + CHUNK);
        var b64 = btoa(binString(bytes, off, end));
        var res = native.offlineChunk(b64);
        if (res !== 'OK') {
          try { native.offlineAbort(); } catch (e) {}
          fail(String(res || 'Writing the video failed'));
        }
        if (onSaveProgress && ci % 4 === 0) onSaveProgress(ci / totalChunks);
        if (ci % 8 === 0) await sleep(0);
      }
      var saved = native.offlineEnd();
      if (!saved || String(saved).indexOf('ERR:') === 0) fail(String(saved || 'Could not save the video').replace(/^ERR:/, ''));
      return { path: String(saved), native: true };
    }
    var blob = new Blob([bytes], { type: 'video/mp4' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return { path: 'Downloads/' + name + ' (browser download)', native: false };
  }

  /* ------------------------------------------------------------------ script cleaning */

  function cleanLine(s) {
    var t = String(s || '').trim();
    if (!t) return '';
    if (/^(```|~~~)/.test(t)) return '';
    if (/^[-*_=]{3,}$/.test(t)) return '';
    t = t.replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+\u2022]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]{1,3}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/[\p{L}\p{N}]/u.test(t)) return '';
    return t;
  }

  function parseScript(text) {
    var raw = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var line = cleanLine(raw[i]);
      if (line) out.push(line);
    }
    return out;
  }

  /* ------------------------------------------------------------------ UI */

  var els = {};
  var features = { tts: 'checking', ttsText: 'Checking\u2026', video: false, audio: null };

  function setLog(msg) {
    if (!els.log) return;
    var d = document.createElement('div');
    d.textContent = msg;
    els.log.appendChild(d);
    while (els.log.childNodes.length > 5) els.log.removeChild(els.log.firstChild);
  }

  function setProgress(p, stage) {
    if (els.bar) els.bar.style.width = Math.max(0, Math.min(100, p * 100)).toFixed(1) + '%';
    if (els.stage && stage) els.stage.textContent = stage;
    if (els.pct) els.pct.textContent = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%';
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  function setChip(el, ok, text) {
    if (!el) return;
    el.className = 'chip ' + (ok === 'pending' ? 'pending' : ok ? 'ok' : 'bad');
    el.textContent = (ok === 'pending' ? '\u23f3 ' : ok ? '\u2713 ' : '\u2715 ') + text;
  }

  function updateButtons() {
    var ok = features.tts === 'ready' && features.video && !!features.audio && !state.running;
    if (els.renderBtn) {
      els.renderBtn.disabled = !ok;
      els.renderBtn.textContent = state.running ? 'Rendering on this phone\u2026' : '\u25b6 Render video on this phone';
    }
    if (els.cancelBtn) show(els.cancelBtn, state.running);
  }

  function featureMessage() {
    var parts = [];
    if (features.tts === 'failed') {
      parts.push('Phone text-to-speech is not ready: ' + (features.ttsText || 'unknown error') +
        '. Open Android Settings \u2192 System \u2192 Languages & input \u2192 Text-to-speech output, choose an engine and download an offline English voice (on some phones: Settings \u2192 Accessibility \u2192 Text-to-speech). Then reopen Offline mode.');
    }
    if (!features.video || !features.audio) {
      var missing = !features.video ? 'H.264 video encoding' : 'AAC/Opus audio encoding';
      parts.push('On-phone rendering needs WebCodecs (' + missing + '), which this Android System WebView does not provide. Update "Android System WebView" and "Chrome" from the Play Store, then reopen the app.');
    }
    return parts.join(' ');
  }

  function renderFeatureUI() {
    setChip(els.chipTts, features.tts === 'ready' ? true : features.tts === 'checking' ? 'pending' : false,
      features.tts === 'ready' ? 'Narration: ' + features.ttsText : features.tts === 'checking' ? 'Checking text-to-speech\u2026' : 'Text-to-speech unavailable');
    setChip(els.chipVideo, features.video && !!features.audio,
      features.video && features.audio ? 'On-phone video encoder ready' : 'Video encoder missing in this WebView');
    var msg = featureMessage();
    if (els.featureMsg) {
      els.featureMsg.textContent = msg;
      els.featureMsg.hidden = !msg;
    }
    if (els.recheckBtn) els.recheckBtn.hidden = !msg;
    updateButtons();
  }

  async function detectFeatures() {
    features = { tts: 'checking', ttsText: 'Checking\u2026', video: false, audio: null };
    renderFeatureUI();
    if (MOCK) {
      features.tts = 'ready';
      features.ttsText = 'test tones (browser preview)';
    } else if (native && native.ttsStatus) {
      var st = '';
      for (var i = 0; i < 75; i++) {
        try { st = String(native.ttsStatus() || ''); } catch (e) { st = 'failed:' + e.message; }
        if (st !== 'pending') break;
        await sleep(200);
      }
      if (st === 'ready') {
        features.tts = 'ready';
        features.ttsText = 'phone text-to-speech ready';
      } else {
        features.tts = 'failed';
        features.ttsText = st.indexOf('failed:') === 0 ? st.slice(7) : 'Text-to-speech engine unavailable';
      }
    } else if (!native) {
      features.tts = 'failed';
      features.ttsText = 'open this page in the RenderFlow Android app';
    } else {
      features.tts = 'failed';
      features.ttsText = 'text-to-speech bridge not available in this build';
    }
    if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined' || typeof VideoFrame === 'undefined' || !window.Mp4Muxer) {
      features.video = false;
      features.audio = null;
    } else {
      features.video = !!(await pickVideoCodec(720, 1280, 2400000));
      features.audio = await pickAudioCodec();
    }
    renderFeatureUI();
  }

  function readSettings() {
    var rate = parseFloat(els.rate.value) || 1;
    var sizeKey = els.size.value === '1080' ? '1080' : '720';
    return {
      script: els.script.value,
      theme: els.theme.value,
      size: sizeKey,
      rate: rate,
      music: !!els.music.checked
    };
  }

  function saveSettings() {
    try {
      var s = readSettings();
      localStorage.setItem('rf_offline_v1', JSON.stringify({ script: s.script, theme: s.theme, size: s.size, rate: s.rate, music: s.music }));
    } catch (e) { /* ignore */ }
  }

  function restoreSettings() {
    try {
      var raw = localStorage.getItem('rf_offline_v1');
      if (!raw) return;
      var s = JSON.parse(raw);
      if (typeof s.script === 'string') els.script.value = s.script;
      if (s.theme && THEMES[s.theme]) els.theme.value = s.theme;
      if (s.size === '1080' || s.size === '720') els.size.value = s.size;
      if (typeof s.rate === 'number') els.rate.value = String(Math.max(0.7, Math.min(1.4, s.rate)));
      if (typeof s.music === 'boolean') els.music.checked = s.music;
    } catch (e) { /* ignore */ }
  }

  function updateRateLabel() {
    if (els.rateVal) els.rateVal.textContent = (parseFloat(els.rate.value) || 1).toFixed(2) + '\u00d7';
  }

  async function startRender() {
    if (state.running) return;
    state.error = '';
    state.result = null;
    window.__rfError = '';
    show(els.errBox, false);
    show(els.result, false);
    var s = readSettings();
    var lines = parseScript(s.script);
    if (!lines.length) {
      state.error = 'Write at least one spoken line in the script box.';
      showError(state.error);
      return;
    }
    if (lines.length > MAX_LINES) {
      state.error = 'Too many lines (' + lines.length + '). Offline mode supports up to ' + MAX_LINES + ' lines per video.';
      showError(state.error);
      return;
    }
    if (lines.join(' ').length > MAX_CHARS) {
      state.error = 'Script is too long (' + lines.join(' ').length + ' characters). Offline mode supports up to ' + MAX_CHARS + ' characters per video.';
      showError(state.error);
      return;
    }
    if (features.tts !== 'ready' || !features.video || !features.audio) {
      state.error = featureMessage() || 'This device is missing a required encoder.';
      showError(state.error);
      return;
    }
    state.running = true;
    state.cancelled = false;
    window.__rfState = 'rendering';
    window.__rfResult = null;
    state.lastStage = '';
    saveSettings();
    show(els.result, false);
    show(els.progress, true);
    if (els.log) els.log.textContent = '';
    setProgress(0, 'Preparing\u2026');
    updateButtons();
    var st = { cancelled: false };
    state.activeToken = st;
    try {
      var W = s.size === '1080' ? 1080 : 720;
      var H = s.size === '1080' ? 1920 : 1280;
      var bitrate = s.size === '1080' ? 4800000 : 2600000;
      setLog('Script: ' + lines.length + ' line' + (lines.length === 1 ? '' : 's') + ' \u00b7 ' + W + '\u00d7' + H + ' \u00b7 ' + (THEMES[s.theme] || THEMES.sunset).name + ' theme' + (s.music ? ' \u00b7 music bed' : ' \u00b7 no music'));
      var res = await renderAll({
        lines: lines,
        themeKey: s.theme,
        rate: s.rate,
        music: s.music,
        W: W,
        H: H,
        bitrate: bitrate
      }, function (p, stage) {
        setProgress(p, stage);
        if (stage && stage !== state.lastStage) {
          state.lastStage = stage;
          if (!/^Rendering video frames/.test(stage)) setLog(stage);
        }
      }, st);
      if (!res) {
        // cancelled
        state.running = false;
        window.__rfState = 'idle';
        show(els.progress, false);
        updateButtons();
        return;
      }
      setProgress(0.94, 'Saving to Downloads/RenderFlow\u2026');
      var name = 'RenderFlow-Offline-' + stampName() + '.mp4';
      var saved = await saveBuffer(res.bytes, name, function (p) {
        setProgress(0.94 + 0.05 * p, 'Saving to Downloads/RenderFlow\u2026');
      });
      setProgress(1, 'Done');
      state.lastBytes = res.bytes;
      state.result = {
        path: saved.path,
        native: saved.native,
        bytes: res.bytes.length,
        duration: res.duration,
        width: res.width,
        height: res.height,
        lines: res.lines
      };
      showResult(state.result);
      window.__rfState = 'done';
      window.__rfResult = {
        path: state.result.path,
        bytes: state.result.bytes,
        duration: state.result.duration,
        width: state.result.width,
        height: state.result.height,
        lines: state.result.lines
      };
      state.running = false;
      updateButtons();
    } catch (e) {
      state.running = false;
      if (st.cancelled) {
        window.__rfState = 'idle';
        show(els.progress, false);
        updateButtons();
        return;
      }
      var msg = e && e.message ? e.message : String(e);
      state.error = msg;
      window.__rfError = msg;
      window.__rfState = 'error';
      setLog('Error: ' + msg);
      showError(msg);
      updateButtons();
    }
  }

  function showError(msg) {
    if (!els.errBox) return;
    els.errBox.textContent = msg;
    els.errBox.hidden = false;
  }

  function showResult(res) {
    if (els.result) {
      if (state.lastPreviewUrl) {
        try { URL.revokeObjectURL(state.lastPreviewUrl); } catch (e) {}
        state.lastPreviewUrl = null;
      }
      var blob = new Blob([res.bytes], { type: 'video/mp4' });
      state.lastPreviewUrl = URL.createObjectURL(blob);
      if (els.video) {
        els.video.src = state.lastPreviewUrl;
        els.video.load();
      }
      var mb = (res.bytes / 1048576).toFixed(2);
      if (els.savedPath) els.savedPath.textContent = res.path;
      if (els.meta) {
        els.meta.textContent = res.width + '\u00d7' + res.height + ' \u00b7 ' + fmtTime(res.duration) + ' \u00b7 ' + mb + ' MB \u00b7 ' + res.lines + ' lines';
      }
      if (els.shareBtn) show(els.shareBtn, !!res.native);
      show(els.result, true);
      if (els.result.scrollIntoView) {
        try { els.result.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
      }
    }
  }

  function cancelRender() {
    state.cancelled = true;
    if (state.activeToken) state.activeToken.cancelled = true;
    if (els.stage) els.stage.textContent = 'Cancelling\u2026';
  }

  function init() {
    els = {
      script: $('script'),
      theme: $('theme'),
      size: $('size'),
      rate: $('rate'),
      rateVal: $('rateVal'),
      music: $('music'),
      chipTts: $('chipTts'),
      chipVideo: $('chipVideo'),
      chipOffline: $('chipOffline'),
      featureMsg: $('featureMsg'),
      recheckBtn: $('recheckBtn'),
      renderBtn: $('renderBtn'),
      cancelBtn: $('cancelBtn'),
      progress: $('progress'),
      bar: $('bar'),
      stage: $('stage'),
      pct: $('pct'),
      log: $('log'),
      errBox: $('errBox'),
      result: $('result'),
      video: $('video'),
      savedPath: $('savedPath'),
      meta: $('meta'),
      shareBtn: $('shareBtn'),
      againBtn: $('againBtn'),
      mockNote: $('mockNote'),
      serverLink: $('serverLink'),
      topNote: $('topNote')
    };
    if (els.chipOffline) {
      els.chipOffline.className = 'chip ok';
      els.chipOffline.textContent = '\u2713 Works without a PC or internet';
    }
    if (MOCK) {
      show(els.mockNote, true);
      if (els.renderBtn) els.renderBtn.title = 'Browser preview uses test tones instead of phone TTS';
    }
    restoreSettings();
    updateRateLabel();
    if (els.rate) els.rate.addEventListener('input', function () { updateRateLabel(); saveSettings(); });
    ['theme', 'size', 'music', 'script'].forEach(function (id) {
      if (els[id]) els[id].addEventListener('change', saveSettings);
    });
    if (els.renderBtn) els.renderBtn.addEventListener('click', function () { startRender(); });
    if (els.recheckBtn) els.recheckBtn.addEventListener('click', function () { detectFeatures(); });
    if (els.cancelBtn) els.cancelBtn.addEventListener('click', cancelRender);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && (features.tts === 'failed' || !features.video || !features.audio)) detectFeatures();
    });
    if (els.shareBtn) els.shareBtn.addEventListener('click', function () {
      try { native.shareLast(); } catch (e) {}
    });
    if (els.againBtn) els.againBtn.addEventListener('click', function () {
      show(els.result, false);
      if (els.script) {
        try { els.script.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
        els.script.focus();
      }
    });
    if (els.serverLink) els.serverLink.addEventListener('click', function (ev) {
      ev.preventDefault();
      try { if (native && native.openSetup) native.openSetup(); } catch (e) {}
    });
    updateButtons();
    detectFeatures().then(function () {
      if (state.error) showError(state.error);
      if (window.__rfOnFeatures) window.__rfOnFeatures(features);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Hooks used by automated tests (desktop Chrome preview).
  window.__rf = {
    render: startRender,
    cancel: cancelRender,
    parseScript: parseScript,
    themes: THEMES,
    getFeatures: function () { return features; },
    getState: function () { return { state: window.__rfState, error: window.__rfError, result: window.__rfResult || null }; }
  };
})();
