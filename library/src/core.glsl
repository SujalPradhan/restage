precision highp float;
precision highp int;
layout(location=0) out vec4 oCol;
layout(location=1) out vec4 oNor;
layout(location=2) out vec4 oAlb;
uniform vec2 uRes;
uniform int uFrame;

#define PI 3.14159265
struct Mat { vec3 c; float rough; float metal; float coat; float glass; vec3 e; float spec; };

uint sd;
float rnd(){ sd=sd*747796405u+2891336453u; uint w=((sd>>((sd>>28u)+4u))^sd)*277803737u; return float((w>>22u)^w)/4294967296.; }
int gm;
bool gSolid=false;
void U(inout float d,float x,int m){ if(x<d){ d=x; gm=m; } }

mat2 rot(float a){ float c=cos(a),s=sin(a); return mat2(c,-s,s,c); }
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
float box(vec3 p,vec3 b,float r){ vec3 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r; }
float box2(vec2 p,vec2 b,float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
float ext(float d2,float z,float h,float r){ vec2 w=vec2(d2,abs(z)-h)+r; return min(max(w.x,w.y),0.)+length(max(w,0.))-r; }
float cyl(vec3 p,float R,float h,float r){ return ext(length(p.xz)-R,p.y,h,r); }
float cap(vec3 p,vec3 a,vec3 b,float r){ vec3 q=p-a,s=b-a; return length(q-s*clamp(dot(q,s)/dot(s,s),0.,1.))-r; }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float smax(float a,float b,float k){ return -smin(-a,-b,k); }

//SCENE

#ifndef LMAX
#define LMAX 9.
#endif
#ifndef STEPS
#define STEPS 360
#endif
#ifndef TMAX
#define TMAX 40.
#endif
#ifndef EPS
#define EPS .0004
#endif
#ifndef BOUNCES
#define BOUNCES 5
#endif
#ifndef RELAX
#define RELAX .92
#endif

float march(vec3 o,vec3 d,float tm){
  float t=EPS*3.,h=0.;
  for(int i=0;i<STEPS;i++){
    h=map(o+d*t);
    if(h<EPS*(1.+t*.35)) return t;
    t+=h*RELAX;
    if(t>tm) return -1.;
  }
  return h<EPS*20.?t:-1.;
}
vec3 normal(vec3 p,float t){
  vec3 n=vec3(0); float e=EPS*(1.5+t*.35);
  for(int i=0;i<4;i++){ vec3 k=.5773*(2.*vec3((((i+3)>>1)&1),((i>>1)&1),(i&1))-1.); n+=k*map(p+k*e); }
  return normalize(n);
}
void basis(vec3 n,out vec3 u,out vec3 v){ float s=n.z>=0.?1.:-1.,a=-1./(s+n.z),b=n.x*n.y*a; u=vec3(1.+s*n.x*n.x*a,s*b,-s*n.x); v=vec3(b,s+n.y*n.y*a,-n.y); }
vec3 cosDir(vec3 n){ float a=2.*PI*rnd(),r=rnd(); vec3 u,v; basis(n,u,v); return normalize(sqrt(r)*(cos(a)*u+sin(a)*v)+sqrt(1.-r)*n); }
vec3 ggx(vec3 V,vec3 n,float al){
  vec3 u,v; basis(n,u,v); vec3 w=vec3(dot(V,u),dot(V,v),dot(V,n));
  vec3 h=normalize(vec3(al*w.xy,w.z)); float l=dot(h.xy,h.xy);
  vec3 a=l>0.?vec3(-h.y,h.x,0)/sqrt(l):vec3(1,0,0),b=cross(h,a);
  float r=sqrt(rnd()),f=2.*PI*rnd(),x=r*cos(f),y=r*sin(f),s=.5*(1.+h.z);
  y=(1.-s)*sqrt(1.-x*x)+s*y;
  vec3 m=x*a+y*b+sqrt(max(0.,1.-x*x-y*y))*h;
  m=normalize(vec3(al*m.xy,max(1e-6,m.z)));
  return u*m.x+v*m.y+n*m.z;
}
float fres(float c,float f0){ return f0+(1.-f0)*pow(clamp(1.-c,0.,1.),5.); }

vec3 direct(vec3 p,vec3 n){
  vec3 L=vec3(0);
#ifdef SUN
  { vec3 u,v; basis(SUN,u,v); float a=2.*PI*rnd(),r=SUNR*sqrt(rnd()); vec3 d=normalize(SUN+r*(cos(a)*u+sin(a)*v)); float c=dot(n,d);
    if(c>0.){ gSolid=true; float t=march(p,d,TMAX); gSolid=false; if(t<0.) L+=SUNC*c; } }
#endif
#ifdef LIGHTS
  { int i=min(int(rnd()*float(LIGHTS)),LIGHTS-1); vec3 c,u,v,e; light(i,c,u,v,e);
    vec3 q=c+u*(2.*rnd()-1.)+v*(2.*rnd()-1.)-p; float D=length(q); vec3 d=q/D; vec3 ln=cross(u,v); float A=4.*length(ln); ln=normalize(ln);
    float c1=dot(n,d),c2=abs(dot(ln,d));
    if(c1>0.&&c2>.001){ bool sky=e.x<0.; gSolid=true; float t=march(p,d,sky?TMAX:D-EPS*12.); gSolid=false;
      if(t<0.) L+=min((sky?env(d)*-e.x:e)*c1*c2*A/(D*D*PI+.02)*float(LIGHTS),vec3(LMAX)); } }
#endif
  return L;
}

vec4 trace(vec3 o,vec3 d,out vec4 aN,out vec4 aA){
  vec3 L=vec3(0),T=vec3(1); float al=0.; aN=vec4(0); aA=vec4(0); bool first=true,lit=false; float fogT=1.; vec3 fogC=vec3(0);
  for(int b=0;b<BOUNCES;b++){
    float t=march(o,d,TMAX);
    if(t<0.){
      if(first){
#ifdef TRANSPARENT
        return vec4(0);
#else
        L+=T*env(d); al=1.; if(aN.w==0.){ aA=vec4(1); aN=vec4(0,0,0,TMAX); } break;
#endif
      }
#ifdef LIGHTS
      if(!lit)
#endif
      L+=T*env(d);
      break;
    }
    vec3 p=o+d*t,n=normal(p,t); map(p); int m=gm;
    vec3 g=n; Mat q=surface(m,p,n);
    if(first){ al=1.;
#ifdef FOG
      fogT=fog(o,d,t,fogC);
#endif
    }
    if(q.glass>0.){
      float f=fres(abs(dot(d,n)),.05)*q.glass;
      if(first&&aN.w==0.){ aN=vec4(n,t); aA=vec4(1); }
      if(rnd()<f){ d=reflect(d,n); o=p+n*EPS*6.; }
      else { T*=q.c; o=p+d*max(EPS*12.,q.e.x); }
      continue;
    }
    if(dot(n,d)>0.) n=normalize(n-1.02*dot(n,d)*d);
    if(first){ aN=vec4(n,t); aA=vec4(q.c,1); first=false; }
#ifdef LIGHTS
    if(!lit||q.e.x<0.) L+=T*abs(q.e);
#else
    L+=T*q.e;
#endif
    vec3 V=-d; float r=rnd(); vec3 po=p+g*EPS*(4.+t*.5);
    if(q.coat>0.){ float f=fres(dot(V,n),.04)*q.coat; if(r<f){ d=reflect(d,normalize(mix(g,n,.35))); if(dot(d,g)<=0.) break; o=po; continue; } r=(r-f)/(1.-f); }
    float a=max(q.rough*q.rough,.002);
    vec3 h=ggx(V,n,a);
    if(q.metal>.5){ d=reflect(d,h); if(dot(d,g)<=0.) break; T*=q.c+(1.-q.c)*pow(1.-max(dot(V,h),0.),5.); o=po; }
    else if(r<fres(max(dot(V,h),0.),.04)*q.spec){ d=reflect(d,h); if(dot(d,g)<=0.) break; o=po; }
    else { T*=q.c; o=po;
#if defined(SUN)||defined(LIGHTS)
      L+=T*direct(po,n);
#endif
      d=cosDir(n); if(dot(d,g)<=0.) d=reflect(d,g); lit=true; }
    if(b>2){ float k=max(T.x,max(T.y,T.z)); if(rnd()>k) break; T/=k; }
  }
  L=min(L,vec3(CLAMP));
  return vec4(L*fogT+fogC,al);
}

void main(){
  uvec2 ip=uvec2(gl_FragCoord.xy); sd=ip.x*1973u+ip.y*9277u+uint(uFrame)*26699u+1u; sd=sd*747796405u+2891336453u; rnd(); sd^=ip.y*7919u; rnd();
  vec3 ro,ta; float fl,ap,fd; vec2 sh; camera(ro,ta,fl,ap,fd,sh);
  float r1=2.*rnd(),r2=2.*rnd(); vec2 j=vec2(r1<1.?sqrt(r1)-1.:1.-sqrt(2.-r1),r2<1.?sqrt(r2)-1.:1.-sqrt(2.-r2));
  vec2 uv=(2.*(gl_FragCoord.xy+j*.9)-uRes)/uRes.y+sh;
  vec3 w=normalize(ta-ro),u=normalize(cross(w,vec3(0,1,0))),v=cross(u,w);
  vec3 d=normalize(uv.x*u+uv.y*v+fl*w);
  if(ap>0.){ vec3 f=ro+d*fd/dot(d,w); float a=2.*PI*rnd(),r=ap*sqrt(rnd()); ro+=r*(cos(a)*u+sin(a)*v); d=normalize(f-ro); }
  vec4 n,a; vec4 c=trace(ro,d,n,a);
  if(any(isnan(c))||any(isinf(c))) c=vec4(0,0,0,1);
  if(any(isnan(n))) n=vec4(0,0,1,1);
  oCol=c; oNor=n; oAlb=vec4(a.rgb,1);
}
