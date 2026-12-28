#version 300 es
precision highp float;
precision highp sampler3D;

in vec3 pos, normal, eye;
in float ao;
out vec4 color;
uniform sampler3D grain;
uniform int m;
uniform vec3 base, light;
uniform float fade, edge;

float field(float scale){
  vec3 v=pos*scale;
  return texture(grain,(floor(v)+smoothstep(0.,1.,fract(v))+.5)/128.).r-.5;
}
void main(){
  vec3 n=normalize(normal);
  float A=m==0?.24+.76*ao:m==8?.67+.33*ao:.38+.56*ao;
  float key=max(0.,dot(n,vec3(-.52,.74,.43)));
  float rim=pow(max(0.,1.-n.z),3.);
  float gloss=pow(max(0.,dot(n,vec3(-.33,.44,.835))),40.)+
    .7*pow(max(0.,dot(n,vec3(.88,.17,.44))),55.);
  float vein=field(.06), mid=field(.29), pores=field(1.85), mottling=field(.65);
  float v1=max(0.,1.-abs(vein+.104*mid+.024*mottling)*50.);
  float v2=max(0.,1.-abs(mid+.09*mottling)*28.);
  float blood=(v1*v1*.61+v2*.32)*(.67+mid)*(m==0?1.15:m==8?1.4:m>=15?.15:.92);
  float lum=pow(A,.76)*(.46+.4*key+.13*n.z+.065*n.y)+.08*eye.z/90.;
  float shine=A*(gloss*(40.+pores*82.)+rim*66.)+pores*25.+mid*10.+mottling*13.;
  if(m==1){
    float fold=.5+.5*cos(pos.z*2.5+abs(pos.x)*.43+pos.y*.7+vein*6.+mid*1.35+sin(pos.x*.2)*1.5);
    shine-=39.*fold*fold;
  }
  float rough=0.;
  if(m==8){
    rough=max(0.,field(.11)+mid*.33+.13);
    shine+=gloss*39.+pores*9.;
  }
  vec3 rgb=base+lum*light+shine-blood*vec3(52,98,77)+vein*vec3(0,16,12)+rough*vec3(58,116,61);
  float alpha=fade*mix(1.,smoothstep(0.,50.16,114.-max(abs(eye.x),abs(eye.y))),edge);
  color=vec4(clamp(rgb/255.,0.,1.)*alpha,alpha);
}
