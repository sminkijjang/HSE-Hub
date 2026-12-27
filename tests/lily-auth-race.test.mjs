import {makeChecker, deferred, flush, tick, makeSession, createContext, runCode, readSrc, injectBridge} from './isolation-harness.mjs';
const src=injectBridge(readSrc('js/auth.js'),`window.__race={state,applySession,logout,queueAuthEvent,setSb(c){state.sb=c;}};`);
const {out,check}=makeChecker();
function fixture(){
  const env=createContext({readyState:'loading'});
  runCode(env.context,src,'js/auth.js');
  const A=env.ctx.__race;
  let gets=[],roles=[],signouts=[];
  const client={auth:{getSession(){let d=deferred();gets.push(d);return d.promise;},signOut(){let d=deferred();signouts.push(d);return d.promise;}},rpc(){let d=deferred();roles.push(d);return d.promise;}};
  A.setSb(client);
  function session(uid){return {data:{session:makeSession(uid)},error:null};}
  async function apply(uid){let p=A.applySession(makeSession(uid),'login');await flush();roles.at(-1).resolve({data:{role:'member'}});await p;}
  return {env,A,gets,roles,signouts,session,apply,H:env.ctx.HSEAuth};
}
{
 let f=fixture();await f.apply('A');let p=f.H.refresh();await f.apply('B');f.gets[0].resolve(f.session('A'));await flush();
 if(f.roles.length>2)f.roles.at(-1).resolve({data:{role:'member'}});await p;
 check('old refresh A after newer login B must not restore A',f.H.session()?.user?.id==='B');
}
{
 let f=fixture();await f.apply('A');let a=f.H.refresh(),b=f.H.refresh();f.gets[1].resolve(f.session('B'));await flush();f.roles.at(-1).resolve({data:{role:'member'}});await b;f.gets[0].reject(new Error('stale'));await a;
 check('old failed refresh must not lock newer B',f.H.session()?.user?.id==='B'&&f.H.sessionReady());
}
{
 let f=fixture();await f.apply('A');let p=f.A.applySession(makeSession('A'),'sync');await flush();let pending=f.roles.at(-1);f.A.logout();f.signouts[0].resolve({error:null});await flush();pending.resolve({data:{role:'admin'}});await p;
 check('stale admin role after successful logout must not restore role',!f.H.session()&&!f.H.isAdmin()&&f.H.role()===null);
}
{
 let f=fixture();await f.apply('A');f.A.logout();await f.apply('B');f.signouts[0].resolve({error:null});await flush();
 check('old logout completion must not clear confirmed newer B',f.H.session()?.user?.id==='B');
}
{
 let f=fixture();await f.apply('A');f.A.queueAuthEvent('SIGNED_IN',makeSession('B'));let p=f.H.refresh();f.gets[0].resolve(f.session('A'));await p;await tick(5);
 if(f.roles.length>1)f.roles.at(-1).resolve({data:{role:'member'}});await flush();
 check('refresh during queued B event cannot overwrite B',f.H.session()?.user?.id==='B');
}
{
 let f=fixture();await f.apply('A');f.A.logout();f.A.queueAuthEvent('SIGNED_IN',makeSession('A'));await tick(5);
 check('unrequested repeated SIGNED_IN cannot restore former token during logout',!f.H.sessionReady()&&Object.keys(f.H.authHeaders()).length===0&&f.A.state.logoutPending);
 f.signouts[0].resolve({error:null});await flush();
}
console.log(`AUTH RACE: ${out.passed}/${out.passed+out.failed} PASS`);process.exit(out.failed?1:0);
