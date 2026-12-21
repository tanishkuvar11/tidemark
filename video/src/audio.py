"""Builds the soundtrack: narration + an original music bed + soft effects, all synthesised here.
   audio.py <out.wav>   Music ducks under the voice. Final loudness is set to about -14 LUFS by ffmpeg."""
import json, sys, os, subprocess
import numpy as np, soundfile as sf
from scipy.signal import fftconvolve, butter, sosfilt
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); SR=48000; rng=np.random.default_rng(7)
T=json.load(open(f'{R}/work/timeline.json', encoding='utf-8')); N=int((T['total'] + .5) * SR)
def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=SR, output='sos'), x, axis=0)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=SR, output='sos'), x, axis=0)
def add(buf, x, t, g=1.0, pan=0.0):
    i=int(t * SR); x=x[:max(0, len(buf) - i)]
    if i<0 or not len(x): return
    l, r=np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4); buf[i:i + len(x), 0]+=x * g * l * 1.414; buf[i:i + len(x), 1]+=x * g * r * 1.414
mid=lambda m: 440 * 2 ** ((m - 69) / 12)
# --- voice
vo=np.zeros(N)
for k, (s, e) in T['at'].items():
    x, _=sf.read(f'{R}/work/vo/{k}.wav'); i=int(s * SR); vo[i:i + len(x)]+=x[:N - i]
vo=hp(vo, 75); vo=vo / (np.sqrt(np.mean(vo[np.abs(vo)>.01] ** 2)) + 1e-9) * .12
# --- music: D major, slow pads; a gentle arpeggio enters with the logo
mus=np.zeros((N, 2)); bar=60 / 84 * 4
CH=[[50, 57, 61, 64, 66], [47, 54, 57, 62, 66], [43, 50, 59, 62, 66], [45, 52, 57, 62, 64]]
calm=[[47, 54, 59, 61, 66], [43, 50, 57, 59, 62]]
tl=T['at']['p6'][0] - .3; end=T['total']
def pad(notes, d):
    n=int((d + 2.2) * SR); t=np.arange(n) / SR; env=np.minimum(1, t / 1.6) * np.where(t<d, 1, np.exp(-(t - d) / .8)); o=np.zeros((n, 2))
    for j, m in enumerate(notes):
        for c in range(2):
            for det in (-.0016, .0016):
                f=mid(m) * (1 + det * (1 if c else -1.2)); ph=rng.uniform(0, 6.28)
                o[:, c]+=sum(np.sin(2 * np.pi * f * h * t + ph * h) / h ** 2.1 for h in range(1, 6)) * (.8 if j==0 else .45)
    return o * env[:, None] * (1 + .08 * np.sin(2 * np.pi * .13 * t))[:, None]
t=0.0; i=0
while t<end:
    first=t<tl - .1; ch=(calm if first else CH)[i % (2 if first else 4)]; d=min(bar * 2, (tl - t) if first else 99); x=pad(ch, d); k=int(t * SR); m=min(len(x), N - k); mus[k:k + m]+=x[:m] * .055
    if not first:
        for s in range(16):
            tt=t + s * bar / 8; n=int(1.6 * SR); q=np.arange(n) / SR; f=mid(ch[[1, 3, 4, 2, 3, 4, 2, 3][s % 8]] + 12); y=(np.sin(2 * np.pi * f * q) + .25 * np.sin(4 * np.pi * f * q) * np.exp(-q * 9)) * np.exp(-q * 4.2) * np.minimum(1, q / .006)
            add(mus, y, tt, .030 * (1.25 if s % 8==0 else .85), .45 * np.sin(s * 1.7))
    t+=d; i=0 if first and t>=tl - .1 else i + 1
ir=np.exp(-np.arange(int(2.4 * SR)) / SR * 2.6)[:, None] * rng.normal(size=(int(2.4 * SR), 2)); ir=lp(hp(ir, 250), 5200); ir/=np.sqrt((ir ** 2).sum(0)); 
wet=np.stack([fftconvolve(mus[:, c], ir[:, c])[:N] for c in range(2)], 1); mus=lp(mus, 5200) + wet * .5
# --- effects
fx=np.zeros((N, 2))
for c in T['cues']:
    if c['k']=='tick': q=np.arange(int(.09 * SR)) / SR; add(fx, np.sin(2 * np.pi * [880, 660, 587, 494][c['v']] * q) * np.exp(-q * 60) * np.minimum(1, q / .002), c['t'], .05)
    if c['k']=='pop': q=np.arange(int(.14 * SR)) / SR; add(fx, np.sin(2 * np.pi * (520 + 260 * np.exp(-q * 40)) * q) * np.exp(-q * 34) * np.minimum(1, q / .003), c['t'], .055)
    if c['k'] in ('whoosh', 'split'):
        n=int(.75 * SR); q=np.arange(n) / n; w=lp(hp(rng.normal(size=n), 300), 2200) * np.sin(np.pi * q) ** 2.4; add(fx, w, c['t'], .05 if c['k']=='whoosh' else .035)
    if c['k']=='click': q=np.arange(int(.05 * SR)) / SR; add(fx, np.sin(2 * np.pi * 1500 * q) * np.exp(-q * 160), c['t'], .05)
    if c['k']=='node': q=np.arange(int(.9 * SR)) / SR; add(fx, np.sin(2 * np.pi * mid([74, 78, 81, 83, 86][c['v']]) * q) * np.exp(-q * 5) * np.minimum(1, q / .008), c['t'], .035, -.3 + c['v'] * .15)
    if c['k']=='rise':
        n=int(2.4 * SR); q=np.arange(n) / n; add(fx, lp(hp(rng.normal(size=n), 200), 1400) * q ** 2 * np.sin(np.pi * q) ** .6, c['t'], .03)
    if c['k']=='boom': q=np.arange(int(1.8 * SR)) / SR; add(fx, np.sin(2 * np.pi * (46 * q + 26 * (1 - np.exp(-q * 9)) / 9)) * np.exp(-q * 2.6) * np.minimum(1, q / .008), c['t'], .30)
    if c['k']=='chime':
        for j, m in enumerate((74, 78, 81, 86)): q=np.arange(int(2.2 * SR)) / SR; add(fx, np.sin(2 * np.pi * mid(m) * q) * np.exp(-q * 2.6) * np.minimum(1, q / .01), c['t'] + j * .09, .028, -.4 + j * .27)
fx=fx + np.stack([fftconvolve(fx[:, c], ir[:, c])[:N] for c in range(2)], 1) * .25
# --- duck the bed under the voice, fade the ends
env=lp(np.abs(vo), 6); duck=1 - .5 * np.clip(env / .05, 0, 1); duck=lp(np.concatenate([np.ones(SR), duck]), 3)[SR:]
f=np.minimum(1, np.minimum(np.arange(N) / (1.2 * SR), (N - np.arange(N)) / (2.0 * SR)))[:, None]
mus*=.36; fx*=.7
mix=vo[:, None] + (mus * duck[:, None] + fx) * f
rms=lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9); sp=np.abs(vo)>.01
print(f'voice {rms(vo[sp]):.1f} dB, music under voice {rms((mus * duck[:, None] * f)[sp]):.1f} dB, music alone {rms((mus * f)[~sp]):.1f} dB, peak {np.abs(mix).max():.2f}')
raw=f'{R}/work/mix_raw.wav'; sf.write(raw, mix / max(1, np.abs(mix).max() / .95), SR, subtype='PCM_24')
o=subprocess.run(['ffmpeg', '-hide_banner', '-i', raw, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], capture_output=True, text=True).stderr; m=json.loads(o[o.rindex('{'):o.rindex('}') + 1])
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', raw, '-af', f"loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true", '-ar', '48000', sys.argv[1]], check=True)
