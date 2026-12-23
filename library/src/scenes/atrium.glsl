// spp 200
// exposure .85
// denoise 2.5
#define EPS .0006
#define TMAX 120.
#define SUN normalize(vec3(-.62,.62,-.36))
#define SUNR .012
#define SUNC vec3(6.2,4.5,2.9)
#define LIGHTS 3
#define BOUNCES 6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-1.2,1.75,15.); ta=vec3(-1.2,4.4,-20.); fl=1.15; ap=0.; fd=1.; sh=vec2(0); }
vec3 env(vec3 d){ return farCity(d,sky(d,SUN)*1.25,vec3(.34,.42,.54)); }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ e=vec3(-1.25); if(i==0){ c=vec3(-9.,7.5,-12.); u=vec3(0,0,28); v=vec3(0,7.5,0); } else if(i==1){ c=vec3(-1.5,7.5,-42.); u=vec3(7.5,0,0); v=vec3(0,7.5,0); } else { c=vec3(-3.,15.6,-12.); u=vec3(5.,0,0); v=vec3(0,0,28); } }
// 1 floor, 2 white plaster, 3 dark metal, 4 balcony glass, 5 oak, 6 light strip, 7 bench, 8 leaf, 9 rail
float map(vec3 p){
  float d=1e9; U(d,p.y,1);
  float z=mod(p.z,3.)-1.5,y=mod(p.y,4.)-2.;
  float w=box(vec3(p.x+9.25,p.y-7.5,z),vec3(.30,8.,.045),.01); w=min(w,box(vec3(p.x+9.1,y,z),vec3(.06,.05,1.6),.01)); U(d,w,3);
  float r=box(vec3(p.x+3.,p.y-16.,mod(p.z,1.5)-.75),vec3(6.3,.42,.07),.01); r=min(r,box(vec3(p.x+3.,p.y-16.1,mod(p.z,6.)-3.),vec3(6.3,.6,.16),.01)); U(d,r,2);
  U(d,box(p-vec3(8.6,15.95,-12.),vec3(5.4,.5,40.),.01),2);
  float bx=p.x-9.2; float fy=mod(p.y-4.6+2.3,4.6)-2.3; if(p.y<2.) fy=p.y-4.6; if(p.y>14.) fy=p.y-13.8;
  float sl=box(vec3(bx,fy,p.z+12.),vec3(4.2,.24,40.),.03); U(d,sl,2);
  U(d,box(vec3(bx+4.17,fy+.02,p.z+12.),vec3(.05,.035,40.),.005),6);
  U(d,box(vec3(bx+4.05,fy-.75,mod(p.z,2.4)-1.2),vec3(.008,.5,1.185),.004),4);
  U(d,length(vec2(bx+4.05,fy-1.28))-.032,9);
  U(d,length(vec2(p.x-6.2,mod(p.z,9.)-4.5))-.34,2);
  U(d,min(12.3-p.x,box(vec3(p.x-12.25,p.y-8.,mod(p.z,.36)-.18),vec3(.09,9.,.115),.008)),5);
  U(d,max(abs(p.z+42.)-.12,max(min(abs(mod(p.x+.6,2.4)-1.2),abs(y))-.05,-9.3-p.x)),3);
  vec3 b=vec3(p.x+5.6,p.y,mod(p.z+3.,9.)-4.5); U(d,box(b-vec3(0,.40,0),vec3(.46,.045,1.5),.03),5); U(d,box(vec3(b.x,b.y-.18,abs(b.z)-1.15),vec3(.36,.18,.05),.01),3);
  vec3 t=vec3(p.x+5.6,p.y,mod(p.z+7.5,9.)-4.5); U(d,box(t-vec3(0,.32,0),vec3(.62,.32,.62),.05),2);
  float tr=length(vec2(t.x+.05*sin(t.y*2.),t.z))-.055; tr=max(tr,abs(t.y-1.6)-1.4); U(d,tr*.8,5);
  float lf=length((t-vec3(0,3.5,0))*vec3(1.,.85,1.))-1.05; if(lf<.5&&lf-.45<d*2.){ vec3 g=t*6.5; lf+=.34*(sin(g.x*1.3+sin(g.y*1.7))*sin(g.y*1.1+sin(g.z*1.9))*sin(g.z*1.2+sin(g.x*2.1)))+.10*sin(g.x*4.1)*sin(g.y*4.7)*sin(g.z*4.3); lf*=.45; } U(d,lf,8);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.78,.77,.75),.7,0.,0.,0.,vec3(0),.6);
  if(m==1){ vec2 g=p.xz/1.5,i=floor(g),f=abs(fract(g)-.5); float v=fbm(p.xz*1.3+hash(i)*9.); q.c=vec3(.30,.30,.30)*(.88+.22*v+.06*hash(i)); q.rough=.13; q.spec=2.; if(max(f.x,f.y)>.495) q.c*=.6; }
  if(m==3){ q.c=vec3(.10,.105,.115); q.rough=.4; }
  if(m==4){ q.glass=1.; q.c=vec3(.93,.965,.96); q.e.x=.02; }
  if(m==5){ float v=fbm(vec2(p.z*1.2+floor(p.z/.36)*5.,p.y*.35)*vec2(9.,2.)); q.c=mix(vec3(.38,.22,.12),vec3(.54,.34,.19),v); q.rough=.45; }
  if(m==6) q.e=vec3(4.2,3.,1.9);
  if(m==8){ q.c=mix(vec3(.05,.11,.035),vec3(.13,.21,.06),noise(p.xy*9.+p.z*7.)); q.rough=.6; }
  if(m==9){ q.c=vec3(.75); q.metal=1.; q.rough=.25; }
  return q;
}
