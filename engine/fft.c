#include "comm.h"
struct fftp{int n,inv;double*r;fftw_complex*c;double*w,*z;};
static fftw_plan mk(int n,int inv,double*r,fftw_complex*c){fftw_plan p=calloc(1,sizeof*p);p->n=n;p->inv=inv;p->r=r;p->c=c;p->w=malloc(n*sizeof(double));p->z=malloc(2*n*sizeof(double));
 for(int i=0;i<n/2;i++){double a=-TWOPI*i/n;p->w[2*i]=cos(a);p->w[2*i+1]=inv?-sin(a):sin(a);}return p;}
fftw_plan fftw_plan_dft_r2c_1d(int n,double*i,fftw_complex*o,unsigned f){return mk(n,0,i,o);}
fftw_plan fftw_plan_dft_c2r_1d(int n,fftw_complex*i,double*o,unsigned f){return mk(n,1,o,i);}
void fftw_destroy_plan(fftw_plan p){if(p){free(p->w);free(p->z);free(p);}}
void fftw_execute(fftw_plan p){int n=p->n;double*z=p->z;
 if(p->inv)for(int k=0;k<n;k++){int m=k<=n/2?k:n-k;z[2*k]=p->c[m][0];z[2*k+1]=k<=n/2?p->c[m][1]:-p->c[m][1];}
 else for(int k=0;k<n;k++){z[2*k]=p->r[k];z[2*k+1]=0;}
 for(int i=1,j=0;i<n;i++){int b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){double t=z[2*i];z[2*i]=z[2*j];z[2*j]=t;t=z[2*i+1];z[2*i+1]=z[2*j+1];z[2*j+1]=t;}}
 for(int L=2;L<=n;L<<=1){int h=L/2,s=n/L;for(int i=0;i<n;i+=L)for(int k=0;k<h;k++){double wr=p->w[2*k*s],wi=p->w[2*k*s+1],*a=z+2*(i+k),*b=a+2*h;double x=b[0]*wr-b[1]*wi,y=b[0]*wi+b[1]*wr;b[0]=a[0]-x;b[1]=a[1]-y;a[0]+=x;a[1]+=y;}}
 if(p->inv)for(int k=0;k<n;k++)p->r[k]=z[2*k];else for(int k=0;k<=n/2;k++){p->c[k][0]=z[2*k];p->c[k][1]=z[2*k+1];}}
