import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAction, initialState } from '../src/operations.js';
import { messageSignature, signedWhatsAppText } from '../src/message-signature.js';
import { renderInbox } from '../src/inbox.js';

test('replies snapshot authenticated sender and conversation department rather than client supplied labels',()=>{
  let state=initialState();state.currentUserId='larissa';
  const conversation=state.conversations.find(item=>item.status==='active'&&item.agentId==='larissa');assert.ok(conversation);
  const next=applyAction(state,{type:'reply',id:conversation.id,text:'Olá!\nComo posso ajudar?',signature:{label:'Outro nome - Outro setor'},departmentId:'convenios'});
  const message=next.conversations.find(item=>item.id===conversation.id).messages.at(-1);
  assert.equal(message.signature.label,'Larissa Martins - Exames');assert.equal(message.signature.userId,'larissa');assert.equal(message.signature.departmentId,'exames');
  assert.equal(signedWhatsAppText(message),'*Larissa Martins - Exames*\n\nOlá!\nComo posso ajudar?');
  next.users.find(item=>item.id==='larissa').name='Nome novo';next.departments.find(item=>item.id==='exames').name='Novo setor';
  assert.equal(message.signature.label,'Larissa Martins - Exames','History must preserve the labels used when sending');
  assert.equal(state.conversations.find(item=>item.id===conversation.id).messages.at(-1).signature,undefined);
});

test('signature strips formatting and newlines from names while preserving message content and legacy messages',()=>{
  const signature=messageSignature({id:'agent',name:'*Luiza*\n_complemento_'},{id:'exames',name:'`Exames`\r\n~Hospital~'});
  assert.equal(signature.label,'Luiza complemento - Exames Hospital');
  const message={signature,text:'Conteúdo *em destaque*\nSegunda linha.'};
  assert.equal(signedWhatsAppText(message),'*Luiza complemento - Exames Hospital*\n\nConteúdo *em destaque*\nSegunda linha.');
  assert.equal(signedWhatsAppText({text:'Histórico antigo'}),'Histórico antigo');
});

test('inbox renders the saved signature in bold above the body and previews the current sender separately from drafts',()=>{
  let state=initialState();state.currentUserId='larissa';const item=state.conversations.find(row=>row.status==='active'&&row.agentId==='larissa');
  state=applyAction(state,{type:'reply',id:item.id,text:'Conteúdo preservado.'});
  const html=renderInbox(state,{selected:item.id,tab:'all',query:'',department:''});
  assert.ok(html.includes('<strong class="chat-message-signature">Larissa Martins - Exames</strong><p>'));
  assert.ok(html.includes('Conteúdo preservado.'));assert.ok(html.includes('class="reply-signature-preview"'));
  assert.ok(!html.includes('*Larissa Martins - Exames*'));
  state.conversations.find(row=>row.id===item.id).messages.at(-1).signature.label='<img src=x onerror=alert(1)>';
  const escaped=renderInbox(state,{selected:item.id,tab:'all',query:'',department:''});
  assert.ok(escaped.includes('&lt;img src=x onerror=alert(1)&gt;'));assert.ok(!escaped.includes('<img src=x'));
});
