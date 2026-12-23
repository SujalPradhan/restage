// spp 400
// exposure 1.25
#define FOG
#define EPS .001
#define TMAX 230.
#define STEPS 480
#define CENTER vec2(0.,-7.)
#define BOUNCES 4
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-8.,11.,17.); ta=vec3(1.,7.2,-14.); fl=1.5; ap=0.; fd=1.; sh=vec2(0); }
vec3 dusk(vec3 d){ float h=max(d.y,0.),g=max(dot(normalize(vec3(d.x,0,d.z)),normalize(vec3(.6,0,-1.))),0.); vec3 c=mix(vec3(.075,.14,.29),vec3(.010,.024,.075),1.-exp(-h*4.)); return c+vec3(.75,.30,.10)*pow(g,8.)*exp(-h*12.)*.8; }
vec3 env(vec3 d){ return dusk(d); }
float fog(vec3 o,vec3 d,float t,out vec3 c){ float y=o.y+d.y*t,f=exp(-pow(t*.0155,1.8)*exp(-max(y,0.)*.05)); c=(1.-f)*(dusk(normalize(vec3(d.x,.06,d.z)))*.62+vec3(.022,.020,.030)); return f; }
//CITY
float map(vec3 p){ float d=1e9; U(d,city(p),1); U(d,p.y,2); return d; }
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.05,.055,.07),.5,0.,0.,0.,vec3(0),1.);
  vec3 glow=vec3(1.,.46,.16);
  if(m==1){ vec2 id; vec4 f=facade(p,n,id); q.c=mix(vec3(.10,.11,.14),vec3(.05,.065,.10),f.w); q.e=glow*.10*exp(-p.y*1.5);
    if(f.x>.5){ q.metal=1.; q.rough=.08; q.c=vec3(.26,.32,.42); vec2 c=floor(p.xz/CS); float fl=hash(vec2(id.y,c.x*13.+c.y)),lit=step(1.-(.045+.20*f.w*f.w*f.w+.30*step(.95,fl)),f.z); vec3 t=mix(vec3(1.,.58,.25),mix(vec3(1.,.80,.55),vec3(.62,.80,1.),step(.7,hash(c+9.))),hash(c+2.)); q.e+=lit*t*(.35+1.1*hash(id+5.)*hash(id+5.)); }
    if(p.y>tall(floor(p.xz/CS))+1.9) q.e=vec3(2.5,.12,.08); }
  if(m==2){ vec2 r=mod(p.xz,CS); r=min(r,CS-r); float w=min(r.x,r.y); float s=r.x<r.y?p.z:p.x,l=r.x<r.y?p.x:p.z; float big=step(.55,hash(vec2(floor((r.x<r.y?p.x:p.z)/CS+.5),r.x<r.y?1.:2.)));
    q.e=glow*.22*smoothstep(.34,.0,w); vec2 car=vec2(fract(s*3.1+hash(vec2(floor(l*9.),2.))),hash(floor(vec2(s*3.1+hash(vec2(floor(l*9.),2.)),l*9.)))); float on=step(.80-.35*big,car.y)*step(abs(car.x-.5),.16)*step(w,.24)*step(.03,w); q.e+=on*(fract(l/CS+.5)<.5?vec3(3.2,.35,.12):vec3(3.4,2.7,1.8)); q.rough=.25; }
  return q;
}
