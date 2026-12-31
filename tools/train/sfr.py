"""
sfr.py - play every percussion note of four sound banks, for 6_latin_data.py
"""
import tinysoundfont as T,numpy as np,pickle
B='sf/'
FONTS=dict(fluid=B+'x_fluid-soundfont-gm/usr/share/sounds/sf2/FluidR3_GM.sf2',muse=B+'x_musescore-general-soundfont-small/usr/share/sounds/sf3/MuseScore_General_Lite.sf3',gu=B+'gu/package/GeneralUser.sf2',tim=B+'x_timgm6mb-soundfont/usr/share/sounds/sf2/TimGM6mb.sf2')
def render():
    out={}
    for n,p in FONTS.items():
        s=T.Synth(samplerate=44100,gain=0);f=s.sfload(p)
        for note in [37,39,40,54,56,58]+list(range(60,83)):
            for vel in(50,85,120):
                s.program_select(9,f,128,0,True);s.noteon(9,note,vel)
                a=np.frombuffer(bytes(s.generate(66150)),np.float32).reshape(-1,2).mean(1).copy();s.sounds_off_all() if hasattr(s,'sounds_off_all') else s.sounds_off(9)
                s.generate(4410);m=abs(a).max()
                if m>1e-4:
                    st=np.argmax(abs(a)>m*.03);out[n,note,vel]=a[max(0,st-20):]
        print(n,len([k for k in out if k[0]==n]),flush=True)
    pickle.dump(out,open(B+'perc.pkl','wb'));return out
if __name__=='__main__':
    o=render()
