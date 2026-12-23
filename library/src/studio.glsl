#define TRANSPARENT
#define CLAMP 12.
#ifndef EPS
#define EPS .0002
#endif
#define STEPS 440
float soft(vec3 d,vec3 c,vec2 s,float e){
  c=normalize(c); vec3 u=normalize(cross(c,vec3(0,1,.001))),v=cross(u,c); float z=dot(d,c); if(z<=0.) return 0.;
  vec2 q=abs(vec2(dot(d,u),dot(d,v))/z)-s; return smoothstep(e,-e,max(q.x,q.y));
}
vec3 env(vec3 d){
  vec3 c=mix(vec3(.13,.135,.15),vec3(.30,.31,.34),smoothstep(-.5,.9,d.y));
  c+=vec3(4.7,4.55,4.3)*soft(d,vec3(-.85,.95,.5),vec2(.55,.45),.12);
  c+=vec3(5.2,5.5,6.)*soft(d,vec3(1.,.25,-.3),vec2(.16,.95),.07);
  c+=vec3(3.2,3.3,3.6)*soft(d,vec3(-1.,.15,-.6),vec2(.14,.9),.06);
  c+=vec3(.95)*soft(d,vec3(.7,.35,1.),vec2(.38,.7),.25);
  c+=vec3(2.)*soft(d,vec3(.1,1.,-.4),vec2(.8,.3),.12);
  return c*.72;
}
