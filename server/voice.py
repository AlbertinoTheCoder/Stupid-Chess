"""Mittens: local Piper synthesis and phrase-level Praat prosody."""
import os, base64, io, json, re, sys, wave
from pathlib import Path
import numpy as np
from piper import PiperVoice, SynthesisConfig

root = Path(__file__).parent
sys.path.insert(0, str(root / 'voice_lib'))
try:
    import parselmouth as pm
    from parselmouth.praat import call
except ImportError:
    pm = None

voice = PiperVoice.load(str(Path(os.environ.get('SC_VOICE_DIR', root / 'voices')) / 'en_US-libritts_r-medium.onnx'))
rate = voice.config.sample_rate
# Piper duration, pause (ms), pitch accents in semitones, amplitude envelope.
styles = {
    'shock': (1.01, 165, [2, 6, 3, 1, 4, 0], [1, 1.2, .88, 1.12, .91]),
    'laugh': (1.05, 225, [2, 4, 1, 3, 1, -1], [1, .9, 1.12, .87, 1]),
    'stern': (1.19, 255, [0, 1, -1, 0, -2, -3], [.95, 1.14, 1, 1.08, .85]),
    'smug': (1.15, 310, [-1, 2, 0, -1, 1, -2], [.93, 1.08, .9, 1, .83]),
    'happy': (1.06, 135, [1, 3, 1, 2, 2, 0], [1, 1.1, .94, 1.08, .94]),
    'focused': (1.12, 170, [0, 1, 0, .5, 0, -.5], [1, 1.04, 1, .98, .93]),
}

def shape(samples, accents, volume):
    if pm is not None and len(samples) > rate * .12:
        try:
            sound = pm.Sound(samples, sampling_frequency=rate)
            manip = call(sound, 'To Manipulation', .01, 72, 350)
            tier = call(manip, 'Extract pitch tier')
            count = call(tier, 'Get number of points')
            if count > 1:
                times = np.array([call(tier,'Get time from index',i+1) for i in range(count)])
                hz = np.array([call(tier,'Get value at index',i+1) for i in range(count)])
                shifts = np.interp(times, np.linspace(times[0],times[-1],len(accents)), accents)
                # Retain this speaker's natural inflections and vocal tract resonances.
                target = np.clip(hz * 2**(shifts/12), 76, 325)
                call(tier,'Remove points between',0,sound.duration)
                for t,f in zip(times,target):
                    call(tier,'Add point',float(t),float(f))
                call([tier,manip],'Replace pitch tier')
                samples = call(manip,'Get resynthesis (overlap-add)').values[0]
        except pm.PraatError as exc:
            print('Pitch adjustment skipped:',exc,file=sys.stderr)
    return samples*np.interp(np.arange(len(samples)),np.linspace(0,len(samples),len(volume)),volume)

def render(text, face):
    duration, pause, melody, volume = styles.get(face,styles['focused'])
    parts=[]
    for i,phrase in enumerate(re.split(r'(?<=[.!?])\s+',text.strip())):
        if not phrase: continue
        speed, pitch = duration, melody.copy()
        if face=='laugh' and i:
            # Drop into a deliberately dry punchline after a lively first clause.
            speed, pitch = 1.22, [0, 1, -1, -2, -2, -3]
        elif face=='shock' and i:
            speed, pitch = 1.14, [1, 3, 0, 2, -1, -2]
        if phrase.endswith('?'):
            pitch[-2:]=[.5, 3.5]
        if phrase in ('Ha!', 'Oh!', 'Wait!'):
            pitch=[1, 5, 2, 0]
            speed=1.2
        config=SynthesisConfig(speaker_id=3,length_scale=speed/1.12)
        chunks=[c.audio_float_array for c in voice.synthesize(phrase,config)]
        if not chunks: continue
        x=np.concatenate(chunks)
        active=np.flatnonzero(abs(x)>.006)
        if not active.size: continue
        x=x[max(0,active[0]-900):active[-1]+1300]
        if parts: parts.append(np.zeros(int(rate*pause/1000)))
        parts.append(shape(x,pitch,volume))
    if not parts: raise ValueError('No speech')
    audio=np.concatenate(parts)
    buf=io.BytesIO()
    with wave.open(buf,'wb') as wav:
        wav.setparams((1,2,rate,0,'NONE','NONE'))
        wav.writeframes((audio*30000/max(.95,np.max(abs(audio)))).astype('<i2').tobytes())
    return buf.getvalue()

if __name__=='__main__':
    for line in sys.stdin:
        try:
            job=json.loads(line)
            print(base64.b64encode(render(job['text'],job['face'])).decode('ascii'),flush=True)
        except Exception as exc:
            print(str(exc),file=sys.stderr)
            print('',flush=True)
