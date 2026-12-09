import assert from 'node:assert/strict';
import test from 'node:test';
import { initialState } from '../src/operations.js';
import { applyQuickReplyAction, conversationQuickReplies, visibleQuickReplies } from '../src/quick-replies.js';
import { renderQuickReplyAdmin, renderQuickReplyModal, quickReplyResults } from '../src/quick-reply-views.js';

const draft = (overrides={}) => ({title:'Boas-vindas',shortcut:'boasvindas',body:'Olá! Como podemos ajudar?',departmentIds:[],active:true,...overrides});
const save = (state,item) => applyQuickReplyAction(state,{type:'saveQuickReply',quickReply:item});
test('admin creates, edits, pauses and audits quick replies without changing other workspace state',()=>{
  const state=initialState();const next=save(state,draft());const item=next.quickReplies[0];
  assert.equal(state.quickReplies,undefined);assert.equal(item.shortcut,'boasvindas');assert.equal(item.active,true);
  assert.deepEqual(next.flow,state.flow);assert.deepEqual(next.conversations,state.conversations);assert.equal(next.audit.length,state.audit.length+1);
  const updated=save(next,{...item,body:'Texto atualizado',active:false});
  assert.equal(updated.quickReplies.length,1);assert.equal(updated.quickReplies[0].body,'Texto atualizado');assert.equal(updated.quickReplies[0].createdAt,item.createdAt);
  assert.equal(conversationQuickReplies(updated,'exames').length,0);assert.equal(visibleQuickReplies(updated).length,1);
});
test('quick replies enforce role, password gate, unique shortcuts, size and department validation',()=>{
  const state=initialState();
  for(const id of ['ana','gabriel'])assert.throws(()=>save({...state,currentUserId:id},draft()),error=>error.status===403);
  assert.throws(()=>save({...state,users:state.users.map(user=>user.id==='admin'?{...user,mustChangePassword:true}:user)},draft()),error=>error.status===403);
  const saved=save(state,draft({shortcut:'/BoasVindas'}));
  assert.equal(saved.quickReplies[0].shortcut,'boasvindas');
  assert.throws(()=>save(saved,draft({shortcut:'BOASVINDAS'})),/atalho já/);
  for(const item of [draft({body:'x'.repeat(2001)}),draft({title:''}),draft({shortcut:'com espaço'}),draft({departmentIds:['missing']}),draft({active:'true'}),draft({id:'missing'})])assert.throws(()=>save(state,item));
});
test('department and general scope exclude other sectors, paused texts, unavailable departments and other actor scopes',()=>{
  let state=save(initialState(),draft());
  state=save(state,draft({title:'Exames',shortcut:'exames',departmentIds:['exames']}));
  state=save(state,draft({title:'Convênios',shortcut:'convenios',departmentIds:['convenios']}));
  state=save(state,draft({title:'Pausada',shortcut:'pausada',active:false}));
  const agent={...state,currentUserId:'larissa'};
  assert.deepEqual(visibleQuickReplies(agent).map(item=>item.shortcut),['boasvindas','exames']);
  assert.equal(conversationQuickReplies(agent,'convenios').length,0);
  assert.deepEqual(conversationQuickReplies(state,'exames').map(item=>item.shortcut),['boasvindas','exames']);
  assert.equal(conversationQuickReplies(agent,'exames','/EXAMES').length,1);
  const inactive={...agent,departments:agent.departments.map(item=>item.id==='exames'?{...item,active:false}:item)};
  assert.equal(conversationQuickReplies(inactive,'exames').length,0);
  assert.deepEqual(visibleQuickReplies(inactive).map(item=>item.shortcut),['boasvindas']);
});
test('a multi-department user only gets the texts for the department of the open conversation',()=>{
  let state=initialState();state=save(state,draft({shortcut:'recepcao',departmentIds:['recepcao']}));state=save(state,draft({shortcut:'agenda',departmentIds:['agendamentos']}));
  state.currentUserId='beatriz';assert.equal(visibleQuickReplies(state).length,2);
  assert.deepEqual(conversationQuickReplies(state,'agendamentos').map(item=>item.shortcut),['agenda']);
});
test('admin surfaces and picker escape text and keep scoped content out of other departments',()=>{
  const state=save(initialState(),draft({title:'<img src=x>',body:'<script>não executar</script>',departmentIds:['exames']}));
  const admin=renderQuickReplyAdmin(state);assert.ok(admin.includes('&lt;img'));assert.ok(!admin.includes('<img src=x>'));
  const results=quickReplyResults(state,'exames');assert.ok(results.includes('&lt;script&gt;'));assert.ok(!results.includes('<script>'));
  assert.ok(!quickReplyResults(state,'recepcao').includes('não executar'));
  assert.ok(renderQuickReplyModal(state,state.quickReplies[0].id).includes('data-step'));
  assert.equal(renderQuickReplyAdmin({...state,currentUserId:'gabriel'}),'');
});
