// spp 600
// exposure 1.15
#define EPS .0015
#define TMAX 260.
#define SUN normalize(vec3(-.90,.34,-.05))
#define SUNR .012
#define SUNC vec3(4.2,3.0,1.9)
#define BOUNCES 5
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-7.,1.,15.); ta=vec3(1.5,24.,-14.); fl=1.25; ap=0.; fd=1.; sh=vec2(0); }
vec3 env(vec3 d){ return farCity(d,sky(d,SUN),vec3(.22,.30,.42)); }
// 1 glass, 2 fins, 3 mullions, 4 concrete
float tower(vec3 p,vec2 b,float r,float h,float fin,float pitch){
  float f=box2(p.xz,b,r),d=max(f,p.y-h); int m=1;
  float s=max(f-fin,.44-abs(fract(p.y)-.5)); s=max(s,p.y-h-.3); if(s<d){ d=s; m=2; }
  vec2 q=abs(mod(abs(p.xz)-b+pitch*.5,pitch)-pitch*.5); float v=max(f-.10,pitch*.5-.035-max(q.x,q.y)); v=max(v,p.y-h-.6); if(v<d){ d=v; m=3; }
  gm=m; return d;
}
float map(vec3 p){
  float d=1e9,x; int m;
  x=tower(p-vec3(9.5,0,-11.),vec2(7.,8.),3.2,64.,.34,1.7); d=x; m=gm;
  x=tower(p-vec3(-19.,0,-33.),vec2(7.,7.),.3,46.,.12,1.1); if(x<d){ d=x; m=gm; }
  x=tower(p-vec3(-3.,0,-58.),vec2(8.,6.),2.5,74.,.18,1.3); if(x<d){ d=x; m=gm; }
  gm=m; if(p.y<d){ d=p.y; gm=4; }
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.50,.52,.55),.6,0.,0.,0.,vec3(0),1.);
  if(m==1){ float u=abs(n.x)>abs(n.z)?p.z:p.x; vec2 id=floor(vec2(u/1.7,p.y)); float h=hash(id),k=hash(id+7.); n=normalize(n+(vec3(h,k,hash(id+3.))-.5)*.014); float f=.38+.62*pow(1.-abs(n.y),1.); q.c=mix(vec3(.30,.40,.50),vec3(.42,.52,.62),h)*f; q.metal=1.; q.rough=.03; if(k>.95) q.e=vec3(.55,.36,.18)*.4; }
  if(m==2){ q.c=vec3(.80,.81,.82); q.metal=1.; q.rough=.35; }
  if(m==3){ q.c=vec3(.12,.13,.15); q.metal=0.; q.rough=.35; }
  if(m==4) q.c=vec3(.3);
  return q;
}
