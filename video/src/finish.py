"""Captions file (.srt) from the timeline."""
import json, os
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
T=json.load(open(f'{R}/work/timeline.json', encoding='utf-8'))
ts=lambda t: f'{int(t//3600):02d}:{int(t//60)%60:02d}:{int(t)%60:02d},{int(round((t%1)*1000))%1000:03d}'
with open(f'{R}/tidemark-demo.srt', 'w', encoding='utf-8', newline='\n') as f:
    for i, (a, b, s) in enumerate(T['caps'], 1): f.write(f'{i}\n{ts(a)} --> {ts(b)}\n{s}\n\n')
print(len(T['caps']), 'captions, total', round(T['total'], 1), 's')
