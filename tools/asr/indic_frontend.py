"""B3.7.1: IndicConformer front end and greedy CTC decoder that reproduce the Colab benchmark pipeline.

Reference: the recovered notebook source (``indic_features`` / ``indic_transcribe``), which called
librosa 0.11.0 ``feature.melspectrogram`` on numpy 2.4. This module re-implements exactly that
configuration with numpy only, so the desktop worker needs no librosa:

  16 kHz mono float32 PCM -> pre-emphasis 0.97 (first sample kept) -> centred STFT
  (n_fft 512, win 400, hop 160, periodic Hann zero-padded to 512 in the centre, constant (zero) padding of
  n_fft//2 at both ends, as librosa >= 0.10) -> power 2.0 -> 80 Slaney mel filters with Slaney area
  normalisation over 0-8000 Hz -> natural log(mel + 2**-24) -> per-channel mean / sample std (ddof=1) + 1e-5
  -> float32 [80, T], with T = 1 + len(x) // 160 and a length tensor [T] (int64).

Greedy CTC: argmax per frame, collapse repeats, drop blank (= len(vocab) = 5632), join pieces, U+2581 -> space,
strip. The RAW transcript is exactly that; any normalisation (NFC, whitespace) is returned separately.

FRONTEND_ID is versioned: a change in any step must get a new id, never silently edit this one.
"""
from __future__ import annotations

import unicodedata

import numpy as np

FRONTEND_ID = "indicconformer_logmel_v1"
SR, N_FFT, WIN, HOP, N_MELS, FMIN, FMAX = 16000, 512, 400, 160, 80, 0.0, 8000.0
PREEMPH, LOG_EPS, STD_EPS = 0.97, 2.0 ** -24, 1e-5


def _hz_to_mel(f):
    """Slaney (librosa htk=False) mel scale: linear below 1 kHz, logarithmic above."""
    f = np.asanyarray(f, dtype=np.float64)
    f_sp, min_log_hz = 200.0 / 3, 1000.0
    min_log_mel, logstep = min_log_hz / f_sp, np.log(6.4) / 27.0
    m = f / f_sp
    return np.where(f >= min_log_hz, min_log_mel + np.log(np.maximum(f, min_log_hz) / min_log_hz) / logstep, m)


def _mel_to_hz(m):
    m = np.asanyarray(m, dtype=np.float64)
    f_sp, min_log_hz = 200.0 / 3, 1000.0
    min_log_mel, logstep = min_log_hz / f_sp, np.log(6.4) / 27.0
    return np.where(m >= min_log_mel, min_log_hz * np.exp(logstep * (m - min_log_mel)), f_sp * m)


def mel_filters() -> np.ndarray:
    """librosa.filters.mel(sr=16000, n_fft=512, n_mels=80, fmin=0, fmax=8000, htk=False, norm='slaney'), float32 [80, 257]."""
    fftfreqs = np.fft.rfftfreq(N_FFT, 1.0 / SR)
    mel_f = _mel_to_hz(np.linspace(_hz_to_mel(FMIN), _hz_to_mel(FMAX), N_MELS + 2))
    fdiff = np.diff(mel_f)
    ramps = np.subtract.outer(mel_f, fftfreqs)
    w = np.zeros((N_MELS, 1 + N_FFT // 2), dtype=np.float32)
    for i in range(N_MELS):
        lower = -ramps[i] / fdiff[i]
        upper = ramps[i + 2] / fdiff[i + 1]
        w[i] = np.maximum(0, np.minimum(lower, upper))
    enorm = 2.0 / (mel_f[2:N_MELS + 2] - mel_f[:N_MELS])
    w *= enorm[:, np.newaxis]
    return w


_MEL = None


def _window() -> np.ndarray:
    """periodic Hann (scipy get_window('hann', 400, fftbins=True)) centred in n_fft, as librosa pads it"""
    n = np.arange(WIN)
    w = (0.5 - 0.5 * np.cos(2.0 * np.pi * n / WIN)).astype(np.float32)
    lpad = (N_FFT - WIN) // 2
    return np.pad(w, (lpad, N_FFT - WIN - lpad))


def features(audio) -> np.ndarray:
    """float32 [80, T] exactly as the reference notebook's indic_features."""
    global _MEL
    if _MEL is None:
        _MEL = mel_filters()
    x = np.asarray(audio, dtype=np.float32)
    if x.ndim != 1 or x.size == 0:
        raise ValueError("audio must be non-empty mono float32")
    y = np.concatenate([x[:1], x[1:] - np.float32(PREEMPH) * x[:-1]])
    yp = np.pad(y, (N_FFT // 2, N_FFT // 2), mode="constant")
    t = 1 + (len(yp) - N_FFT) // HOP
    frames = np.lib.stride_tricks.as_strided(yp, shape=(t, N_FFT), strides=(yp.strides[0] * HOP, yp.strides[0]))
    spec = np.fft.rfft(frames * _window(), axis=1)  # complex64 for float32 input (numpy >= 2)
    power = (np.abs(spec) ** 2).astype(np.float32)  # [T, 257]
    mel = np.einsum("tf,mf->mt", power, _MEL, optimize=True)  # [80, T]
    log_mel = np.log(mel + LOG_EPS).astype(np.float32)
    mean = log_mel.mean(axis=1, keepdims=True)
    std = log_mel.std(axis=1, ddof=1, keepdims=True) + STD_EPS
    return ((log_mel - mean) / std).astype(np.float32)


def model_inputs(audio):
    """the two ONNX inputs: audio_signal float32 [1, 80, T] and length int64 [T]"""
    f = features(audio)
    return {"audio_signal": f[np.newaxis, :, :], "length": np.array([f.shape[1]], dtype=np.int64)}


def greedy_ctc(logits, vocab, blank=None):
    """logits [1, T', V] or [T', V]. Returns (frame_ids, raw_text, normalized_text)."""
    lg = np.asarray(logits)
    if lg.ndim == 3:
        lg = lg[0]
    if blank is None:
        blank = len(vocab)
    if lg.shape[-1] != len(vocab) + 1 or blank != len(vocab):
        raise ValueError(f"vocab/blank mismatch: logits V={lg.shape[-1]}, vocab={len(vocab)}, blank={blank}")
    ids = np.argmax(lg, axis=-1)
    prev, toks = -1, []
    for tok in ids:
        tok = int(tok)
        if tok != prev and tok != blank:
            toks.append(vocab[tok])
        prev = tok
    raw = "".join(toks).replace("\u2581", " ").strip()
    normalized = " ".join(unicodedata.normalize("NFC", raw).split())
    return ids.astype(np.int64), raw, normalized
