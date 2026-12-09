import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createHospitalServer } from '../server/http.mjs';
import { initialState } from '../src/operations.js';
import { applyQuickReplyAction } from '../src/quick-replies.js';

test('HTTP quick replies validate writes, scope projections and never wake the outbox',async context=>{
  let state=initialState();let writes=0,wakes=0;
  for(const [shortcut,departmentIds,active] of [['geral',[],true],['exames',['exames'],true],['convenios',['convenios'],true],['pausada',[],false]])state=applyQuickReplyAction(state,{type:'saveQuickReply',quickReply:{title:shortcut,shortcut,body:'Texto '+shortcut,departmentIds,active}});
  const server=createHospitalServer({appOrigin:'http://127.0.0.1',staticDirectory:process.cwd(),wakeOutbox:()=>wakes++,
    accounts:{async verify(cookie){const actor=state.users.find(user=>user.id===cookie&&user.active);if(!actor)throw Object.assign(new Error('Entre novamente'),{status:401});return actor;}},
    store:{subscribe:()=>()=>{},read:async id=>structuredClone({...state,currentUserId:id}),async act(id,action){state=applyQuickReplyAction({...state,currentUserId:id},action);writes++;return structuredClone(state);}},
  });server.listen(0,'127.0.0.1');await once(server,'listening');context.after(async()=>{server.stopStreams();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const request=async(uid,body)=>{const response=await fetch(`http://127.0.0.1:${server.address().port}${body?'/api/actions':'/api/state'}`,{method:body?'POST':'GET',headers:{Origin:'http://127.0.0.1',...(uid&&{Cookie:'ho_local_session='+uid}),...(body&&{'Content-Type':'application/json'})},...(body&&{body:JSON.stringify(body)})});return{status:response.status,data:await response.json()};};
  const action={type:'saveQuickReply',quickReply:{title:'Nova',shortcut:'nova',body:'Texto novo',departmentIds:['exames'],active:true}};
  assert.equal((await request(undefined,action)).status,401);assert.equal((await request('larissa',action)).status,403);assert.equal((await request('ana',action)).status,403);
  assert.equal((await request('admin',{...action,quickReply:{...action.quickReply,departmentIds:'exames'}})).status,400);
  assert.equal((await request('admin',{...action,quickReply:{...action.quickReply,body:'x'.repeat(2001)}})).status,400);
  assert.equal((await request('admin',action)).status,200);assert.equal(writes,1);assert.equal(wakes,0);
  const admin=(await request('admin')).data.state;assert.equal(admin.quickReplies.length,5);
  const agent=(await request('larissa')).data.state;assert.deepEqual(agent.quickReplies.map(item=>item.shortcut),['geral','exames','nova']);assert.ok(!JSON.stringify(agent.quickReplies).includes('convenios'));
  state.users=state.users.map(user=>user.id==='larissa'?{...user,mustChangePassword:true}:user);
  assert.equal((await request('larissa')).data.state.quickReplies,undefined);
});
