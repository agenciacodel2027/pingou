"""Identidade sonora da Pingou: gera os sons da marca do zero (síntese), sem música de terceiros.

A ideia casa com o visual: a GOTA azul é o "plic" que sobe (o pingo), o AMARELO do visto é o
brilho agudo e o AZUL-NOITE é a base quente e grave. Todo som alegre começa com o pingo e segue
no motivo de três notas, Sol, Ré, Sol (pin-gou!), que sobe em quinta e repousa na oitava.

Rodar:  python gerar_sons.py   (gera WAV e MP3 nesta pasta; precisa de numpy e ffmpeg)
"""
import subprocess, wave
from pathlib import Path
import numpy as np

SR = 44100
AQUI = Path(__file__).resolve().parent
NOTA = {"F4": 349.23, "A4": 440.0, "D5": 587.33, "E5": 659.25, "G5": 783.99, "A5": 880.0,
        "B5": 987.77, "D6": 1174.66, "G6": 1567.98, "B6": 1975.53, "D7": 2349.32}


def env(n, ataque=0.003, queda=0.4):
    t = np.arange(n) / SR
    e = np.exp(-t / queda)
    a = int(ataque * SR)
    if a:
        e[:a] *= np.linspace(0, 1, a)
    return e


def moeda(f, dur=0.9, brilho=1.0, queda=0.35):
    """Timbre de moeda/sino: parciais inarmônicos com quedas diferentes (os agudos somem antes)."""
    n = int(dur * SR); t = np.arange(n) / SR
    parciais = [(1.0, 1.0, 1.0), (2.0, 0.45, 0.6), (2.76, 0.35 * brilho, 0.35), (5.40, 0.18 * brilho, 0.18), (8.93, 0.08 * brilho, 0.09)]
    s = np.zeros(n)
    for razao, amp, q in parciais:
        s += amp * np.sin(2 * np.pi * f * razao * t + razao) * env(n, 0.0015, queda * q)
    return s


def gota(f0=520, f1=1500, dur=0.16):
    """O pingo: um tom que sobe rápido de altura e some, como gota caindo na água."""
    n = int(dur * SR); t = np.arange(n) / SR
    freq = f0 + (f1 - f0) * (1 - np.exp(-t / 0.018))
    fase = 2 * np.pi * np.cumsum(freq) / SR
    return np.sin(fase) * env(n, 0.001, 0.035)


def marimba(f, dur=0.6, queda=0.25):
    n = int(dur * SR); t = np.arange(n) / SR
    s = np.sin(2 * np.pi * f * t) * env(n, 0.004, queda) + 0.25 * np.sin(2 * np.pi * f * 4 * t) * env(n, 0.002, queda * 0.15)
    return s


def base(f, dur, vol=0.18):
    """A base azul-noite: um pad grave e macio, com subida e descida lentas."""
    n = int(dur * SR); t = np.arange(n) / SR
    s = sum(np.sin(2 * np.pi * f * k * t) / k ** 1.6 for k in (1, 2, 3))
    e = np.minimum(1, t / 0.12) * np.exp(-np.maximum(0, t - 0.3) / (dur * 0.45))
    return vol * s * e


def mix(total, *partes):
    out = np.zeros(int(total * SR))
    for quando, som, vol in partes:
        i = int(quando * SR); j = min(len(out), i + len(som))
        out[i:j] += vol * som[: j - i]
    return out


def eco(s, atraso=0.11, ganho=0.22, vezes=3):
    out = s.copy()
    for k in range(1, vezes + 1):
        d = int(atraso * k * SR)
        out[d:] += (ganho ** k) * s[:-d]
    return out


def salvar(nome, s):
    s = s / (np.max(np.abs(s)) + 1e-9) * 0.89
    fade = int(0.02 * SR); s[-fade:] *= np.linspace(1, 0, fade)
    pcm = (s * 32767).astype(np.int16)
    wav = AQUI / f"{nome}.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-codec:a", "libmp3lame", "-b:a", "160k", str(AQUI / f"{nome}.mp3")], check=True)
    print("ok", nome)


# 1. Assinatura da marca (vinheta): ti-lin-TOU, com a base por baixo.
salvar("pingou-assinatura", eco(mix(2.0,
    (0.00, moeda(NOTA["G5"], 0.5, 0.8, 0.25), 0.55),
    (0.13, moeda(NOTA["D6"], 0.5, 0.9, 0.25), 0.6),
    (0.30, moeda(NOTA["G6"], 1.6, 1.0, 0.7), 0.8),
    (0.30, moeda(NOTA["B6"], 1.4, 0.6, 0.5), 0.22),
    (0.28, base(NOTA["G5"] / 4, 1.6), 1.0))))

# 2. Pagou: o pingo da gota e o "gou!" da marca. É o som do dinheiro chegando.
salvar("pagou", eco(mix(1.3,
    (0.00, gota(600, 1700, 0.14), 0.85),
    (0.15, moeda(NOTA["G6"], 1.0, 0.8, 0.45), 0.8),
    (0.15, moeda(NOTA["D6"], 0.9, 0.5, 0.35), 0.3)), 0.09, 0.18))

# 3. Repasse enviado: o motivo ao contrário, descendo com calma (o dinheiro seguindo viagem).
salvar("repasse", mix(1.1,
    (0.00, moeda(NOTA["G6"], 0.5, 0.7, 0.2), 0.45),
    (0.14, moeda(NOTA["D6"], 0.9, 0.6, 0.35), 0.55),
    (0.14, base(NOTA["G5"] / 4, 0.9, 0.12), 1.0)))

# 4. Lembrete de vencimento: marimba macia, sem susto (Mi, Lá).
salvar("lembrete", mix(0.9,
    (0.00, marimba(NOTA["E5"], 0.5), 0.6),
    (0.16, marimba(NOTA["A5"], 0.7, 0.3), 0.7)))

# 5. Atrasou: duas notas graves e abafadas, sérias, mas educadas (Lá, Fá).
salvar("atrasou", mix(0.9,
    (0.00, marimba(NOTA["A4"], 0.5, 0.18), 0.7),
    (0.18, marimba(NOTA["F4"], 0.7, 0.25), 0.75)))

# 6. Toque: o clique dos botões, um pinguinho bem curto.
salvar("toque", gota(900, 2000, 0.07))
