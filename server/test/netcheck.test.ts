import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveInterface } from '../src/netcheck/choice.ts';
import { addressScope, evaluateFirewall, recommendedInterface, type FirewallProfile, type FirewallRule, type InterfaceInfo } from '../src/netcheck/scan.ts';

const iface = (o: Partial<InterfaceInfo>): InterfaceInfo => ({
  id: o.alias ?? 'x',
  alias: 'x',
  index: 1,
  description: '',
  kind: 'ethernet',
  hardware: true,
  displayName: '',
  gateway: null,
  metric: null,
  ipv4: '192.168.1.2',
  network: '',
  category: 'Private',
  firewallProfile: 'Private',
  connectivity: { ipv4: 'Internet', ipv6: 'NoTraffic' },
  addresses: [],
  firewall: { verdict: 'unknown', decidingRules: [], byDefault: false },
  ...o,
});

test('red recomendada: la tarjeta física con internet, no la VPN aunque tenga menor métrica', () => {
  const zt = iface({ alias: 'ZeroTier', hardware: false, gateway: '25.255.255.254', metric: 1 });
  const wifi = iface({ alias: 'Wi-Fi', kind: 'wifi', gateway: '192.168.68.1', metric: 50 });
  const eth = iface({ alias: 'Ethernet', gateway: '192.168.68.1', metric: 25 });
  const noGw = iface({ alias: 'USB', metric: 5 });
  assert.equal(recommendedInterface([zt, wifi, noGw])?.alias, 'Wi-Fi');
  assert.equal(recommendedInterface([zt, wifi, eth])?.alias, 'Ethernet');
  assert.equal(recommendedInterface([zt])?.alias, 'ZeroTier');
  assert.equal(recommendedInterface([iface({ ipv4: null })]), null);
});

test('red guardada: se usa si sigue conectada; si no, la recomendada', () => {
  const wifi = iface({ id: 'wifi', gateway: 'gw', metric: 1 });
  const zt = iface({ id: 'zt', hardware: false });
  assert.deepEqual(resolveInterface([wifi, zt], 'zt')?.source, 'saved');
  assert.equal(resolveInterface([wifi, zt], 'zt')?.iface.id, 'zt');
  assert.equal(resolveInterface([wifi], 'zt')?.iface.id, 'wifi');
  assert.equal(resolveInterface([wifi], 'zt')?.source, 'recommended');
  assert.equal(resolveInterface([wifi, zt], null)?.iface.id, 'wifi');
});

test('cortafuegos: el bloqueo gana, cuentan perfil, protocolo y puerto', () => {
  const node = 'C:/tools/node.exe';
  const profile = (name: FirewallProfile['name'], o: Partial<FirewallProfile> = {}): FirewallProfile => ({ name, enabled: true, defaultInbound: 'Block', localRulesApply: true, ...o });
  const rule = (o: Partial<FirewallRule>): FirewallRule => ({
    name: 'r',
    displayName: 'r',
    enabled: true,
    direction: 'Inbound',
    action: 'Allow',
    profiles: ['Private'],
    source: '',
    protocol: 'TCP',
    localPorts: ['Any'],
    program: node,
    remoteAddresses: ['Any'],
    ...o,
  });
  const v = (p: FirewallProfile, rules: FirewallRule[]) => evaluateFirewall(p, rules, [node.toUpperCase()], 8777).verdict;
  const allowPrivate = rule({});
  const blockPublic = rule({ action: 'Block', profiles: ['Public'] });
  const portRange = rule({ program: 'Any', localPorts: ['8000-9000'], profiles: ['Domain', 'Private', 'Public'] });
  assert.equal(v(profile('Private'), [allowPrivate, blockPublic]), 'allowed');
  assert.equal(v(profile('Public'), [allowPrivate, blockPublic]), 'blocked');
  assert.equal(v(profile('Public'), [portRange]), 'allowed');
  assert.equal(v(profile('Public'), [portRange, blockPublic]), 'blocked');
  assert.equal(v(profile('Private'), [rule({ protocol: 'UDP' })]), 'blocked');
  assert.equal(v(profile('Private'), [rule({ enabled: false })]), 'blocked');
  assert.equal(v(profile('Private', { defaultInbound: 'Allow' }), []), 'allowed');
  assert.equal(v(profile('Public', { enabled: false }), []), 'firewall-off');
  assert.equal(evaluateFirewall(undefined, [], [], 8777).verdict, 'unknown');
});

test('tipo de dirección', () => {
  assert.equal(addressScope('192.168.68.108', 'IPv4'), 'private');
  assert.equal(addressScope('172.20.1.1', 'IPv4'), 'private');
  assert.equal(addressScope('169.254.3.4', 'IPv4'), 'link-local');
  assert.equal(addressScope('100.70.0.1', 'IPv4'), 'shared');
  assert.equal(addressScope('fe80::1%21', 'IPv6'), 'link-local');
  assert.equal(addressScope('fd00::1', 'IPv6'), 'unique-local');
  assert.equal(addressScope('2001:db8::1', 'IPv6'), 'global');
});
