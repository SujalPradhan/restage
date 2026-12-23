// spp 400
// exposure 1.05
#define FOG
#define EPS .001
#define TMAX 230.
#define STEPS 480
#define SUN normalize(vec3(.84,.23,-.16))
#define SUNR .02
#define SUNC vec3(8.,4.2,1.8)
#define CENTER vec2(1.,-9.)
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-6.,7.6,15.); ta=vec3(.5,8.6,-20.); fl=1.55; ap=0.; fd=1.; sh=vec2(0); }
vec3 env(vec3 d){ return sky(d,SUN); }
float fog(vec3 o,vec3 d,float t,out vec3 c){ float y=o.y+d.y*t,f=exp(-pow(t*.021,1.8)*exp(-max(y,0.)*.10)); vec3 h=normalize(vec3(d.x,.05,d.z)); c=(1.-f)*sky(h,SUN)*.95+(1.-f)*vec3(.16,.08,.02)*(.5+.5*d.x); return f; }
//CITY
float map(vec3 p){ float d=1e9; U(d,city(p),1); U(d,p.y,2); return d; }
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.16,.17,.19),.7,0.,0.,0.,vec3(0),1.);
  if(m==1){ vec2 id; vec4 f=facade(p,n,id); vec3 wall=mix(vec3(.34,.33,.33),vec3(.17,.21,.27),f.w); q.c=wall; if(f.x>.5){ q.metal=1.; q.rough=.06; q.c=mix(vec3(.30,.38,.48),vec3(.52,.58,.64),f.y); n=normalize(n+(vec3(f.z,hash(id+2.),hash(id+4.))-.5)*.03); if(f.z>.988) q.e=vec3(1.1,.72,.36)*.7; } else if(abs(n.y)>.5) q.c=vec3(.26,.27,.29); }
  return q;
}
