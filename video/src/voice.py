"""Narration: speaks lines.json ([{id,text}]) with Kokoro (offline, Apache 2.0) to work/vo/<id>.wav at 48 kHz.
Words Kokoro mispronounces are fixed as phonemes in FIX."""
import json, sys, os, hashlib
import numpy as np, soundfile as sf
from scipy.signal import resample_poly
from kokoro_onnx import Kokoro
from kokoro_onnx.tokenizer import Tokenizer
sys.stdout.reconfigure(encoding='utf-8')
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOICE=os.environ.get('TM_VOICE', 'bf_emma'); SPEED=float(os.environ.get('TM_SPEED', '0.96'))
LANG='en-gb' if VOICE.startswith('b') else 'en-us'
FIX={'en-gb': {'lˈak': 'lˈɑːk', 'ɹˈuːpiːz': 'ɹuːpˈiːz', 'ɡɹˈaf': 'ɡɹˈɑːf'}}
def phon(tok, text):
    p=tok.phonemize(text, LANG)
    for a, b in FIX.get(LANG, {}).items(): p=p.replace(a, b)
    return p
if __name__=='__main__':
    lines=json.load(open(sys.argv[1], encoding='utf-8')); out=os.path.join(ROOT, 'work', sys.argv[2] if len(sys.argv)>2 else 'vo'); os.makedirs(out, exist_ok=True)
    k=Kokoro(f'{ROOT}/work/kokoro/kokoro-v1.0.onnx', f'{ROOT}/work/kokoro/voices-v1.0.bin'); tok=Tokenizer()
    dur={}
    for l in lines:
        p=phon(tok, l['text']); a, sr=k.create(p, voice=VOICE, speed=SPEED, is_phonemes=True)
        nz=np.where(np.abs(a)>0.004)[0]; a=a[max(0, nz[0]-600):nz[-1]+2400]
        n=480; w=resample_poly(a, 2, 1).astype(np.float32); w[:n]*=np.linspace(0, 1, n); w[-n:]*=np.linspace(1, 0, n)
        sf.write(f'{out}/{l["id"]}.wav', w, 48000); dur[l['id']]=round(len(w)/48000, 3)
        print(l['id'], dur[l['id']], p)
    json.dump(dur, open(f'{out}/durations.json', 'w'), indent=1)
