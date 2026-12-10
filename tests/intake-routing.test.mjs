import assert from 'node:assert/strict';
import test from 'node:test';
import { createIntakeRouter } from '../server/intake-routing.mjs';

test('intake classification sends only predefined administrative terms and accepts only a matching menu route', async () => {
  let request;
  const classifier = { capabilities: { aiAvailable: true }, async classify(input) {
    request = input;
    return { topicId: 'menu-exames' };
  } };
  const route = createIntakeRouter(classifier);
  assert.equal(await route('Sou Pessoa Fictícia, telefone (64) 90000-1111. Quero o resultado do exame.'), 'menu-exames');
  assert.equal(request.text, 'exame, resultado');
  assert.equal(await route('Quero saber o preço de lentes de contato'), null);
  request = null;
  assert.equal(await route('Quero agendar exame e consulta'), null);
  assert.equal(await route('Não é exame, gostaria da segunda via.'), null);
  assert.equal(request, null);
});

test('rules route unambiguous intents locally and leave greetings to the menu', async () => {
  const route = createIntakeRouter();
  assert.equal(await route('Preciso remarcar minha consulta'), 'menu-agendamentos');
  assert.equal(await route('Falar com a secretaria do consultório'), 'menu-secretarias');
  assert.equal(await route('Olá, boa tarde'), null);
});

test('examples taught by administration resolve to an active menu option and preserve ambiguity', async () => {
  let request;
  const route = createIntakeRouter({ capabilities: { aiAvailable: true }, async classify(input) {
    request = input;
    return { topicId: 'menu-secretarias' };
  } });
  const plan = {
    options: [{ id: 'menu-exames', label: 'Exames' }, { id: 'menu-secretarias', label: 'Secretaria' }],
    rules: [{ optionId: 'menu-secretarias', phrases: ['segunda via do pedido'] }],
  };
  const message = 'Pessoa Exemplo: quero segunda via do pedido de exame.';
  assert.deepEqual(await route.inspect(message, plan), { optionId: 'menu-secretarias', source: 'deepseek' });
  assert.equal(request.text, 'segunda via do pedido');
  assert.equal(await route(message, { ...plan, options: [] }), null);
  assert.equal(await route(message, { ...plan, rules: [...plan.rules, { optionId: 'menu-exames', phrases: ['segunda via'] }] }), null);
});
