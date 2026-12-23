// spp 260
// exposure 1.2
// denoise 2.2
#define EPS .0005
#define TMAX 140.
#define SUN normalize(vec3(.34,.86,-.30))
#define SUNR .012
#define SUNC vec3(9.,6.8,4.6)
#define LIGHTS 4
#define BOUNCES 6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(.55,1.75,9.); ta=vec3(-.35,3.55,-20.); fl=1.25; ap=0.; fd=1.; sh=vec2(0); }
vec3 env(vec3 d){ return sky(d,SUN)*1.3; }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ c=vec3(0,11.6,6.-14.*float(i)); u=vec3(1.1,0,0); v=vec3(0,0,7.); e=vec3(-7.); }
// 1 floor, 2 roof, 3 upright, 4 beam, 5 carton, 6 wood, 7 wall, 8 lamp, 9 yellow, 10 wrap
float map(vec3 p){
  float d=1e9; U(d,p.y,1); float o=p.y-12.; U(d,max(p.z+62.,o),7); U(d,max(14.-p.z,o),7); U(d,max(22.-abs(p.x),o),7);
  float rx=mod(p.x+6.6,13.2)-6.6; U(d,max(max(11.6-p.y,p.y-11.95),1.1-abs(rx)),2);
  float tz=mod(p.z,5.6)-2.8; U(d,box(vec3(p.x,p.y-11.15,tz),vec3(22.,.10,.06),.02),7); U(d,box(vec3(p.x,p.y-10.45,tz),vec3(22.,.06,.05),.02),7); float wx=abs(mod(p.x,1.4)-.7); U(d,max(abs(p.y-10.8)-.36,max(abs(wx-.35-(p.y-10.8)*.45)-.03,abs(tz)-.03))*.8,7);
  float ax=abs(p.x); float k=clamp(floor((ax-3.)/5.4+.5),0.,2.); float x=ax-3.-k*5.4; float sd_=sign(p.x)*(k+1.);
  float bz=2.9,iz=floor(p.z/bz); float z=p.z-(iz+.5)*bz; float lv=1.75,iy=clamp(floor((p.y-.0)/lv),0.,4.); float y=p.y-iy*lv;
  float b=max(max(abs(x)-.75,p.y-9.6),p.z-6.); if(b>.3){ U(d,b,5); }
  else if(b<d) { float cz=max(p.z-5.8,0.);
    U(d,max(box(vec3(abs(x)-.55,p.y-4.7,bz*.5-abs(z)),vec3(.045,4.7,.05),.008),cz),3);
    float br=abs(fract(p.y/1.2)-.5)*2.; U(d,max(max(max(abs(x)-.55,bz*.5-abs(z)-.02),abs(x-(br-.5)*1.1)-.02)*.6,max(p.y-9.3,cz)),3);
    float yb=p.y-clamp(floor(p.y/lv+.5),1.,5.)*lv; U(d,max(box(vec3(abs(x)-.55,yb+.07,z),vec3(.025,.06,1.45),.006),cz),4);
    float cz2=z>0.?1.:0.; float h=hash(vec2(iz*2.+cz2,iy*7.+sd_*31.)),h2=hash(vec2(iz*2.+cz2+50.,iy*3.+sd_*17.)); vec3 c=vec3(x,y-.02,z-(cz2-.5)*1.45);
    if(h2>.10){ U(d,max(max(box(c-vec3(0,.075,0),vec3(.50,.07,.58),.006),-max(abs(c.y-.07)-.035,.14-abs(abs(c.z)-.27))),cz),6);
      float bh=.42+.24*h; float g=box(c-vec3(0,.15+bh,0),vec3(.47,bh,.55),.012); U(d,max(g,cz),h>.7?10:5); }
    d=min(d,min(.725-abs(c.z)+.10,min(iy>3.5?9.:lv-y+.02,y+.2))); }
  vec3 l=vec3(rx,p.y,p.z);
  U(d,box(vec3(ax-1.95,p.y-.45,p.z-5.95),vec3(.05,.45,.05),.02),9);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.62,.64,.66),.7,0.,0.,0.,vec3(0),.6);
  if(m==1){ q.c=vec3(.36,.365,.37)*(.82+.30*fbm(p.xz*.8)); q.rough=.16; q.spec=1.5; float a=abs(abs(p.x)-1.92); if(a<.05) { q.c=vec3(.72,.46,.05); q.rough=.3; } if(max(abs(fract(p.z/6.)-.5),0.)>.4985) q.c*=.6; }
  if(m==2){ q.c=vec3(.55,.57,.60); n=normalize(n+vec3(.25*sin(p.x*22.),0,0)); }
  if(m==3){ q.c=vec3(.035,.12,.27); q.rough=.4; }
  if(m==4){ q.c=vec3(.80,.24,.035); q.rough=.4; }
  if(m==5){ float bz=1.45; vec2 id=vec2(floor(p.z/bz),floor(p.y/1.75)); float h=hash(id+sign(p.x)*9.); q.c=mix(vec3(.42,.28,.165),vec3(.56,.40,.255),h)*(.92+.1*noise(p.yz*40.)); if(abs(mod(p.z,bz)-bz*.5)<.03) q.c*=1.15; q.rough=.8; }
  if(m==6) q.c=vec3(.44,.31,.19);
  if(m==9){ q.c=vec3(.80,.52,.04); q.rough=.35; }
  if(m==10){ q.c=vec3(.60,.66,.72); q.rough=.25; q.coat=.6; }
  return q;
}
