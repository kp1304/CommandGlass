import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveInterface } from '../src/netcheck/choice.ts';
import { buildInterfaces, firewallVerdict, recommendedInterface, type InterfaceInfo } from '../src/netcheck/scan.ts';

const iface = (o: Partial<InterfaceInfo>): InterfaceInfo => ({
  id: o.alias ?? 'x',
  alias: 'x',
  description: '',
  kind: 'ethernet',
  hardware: true,
  network: '',
  category: 'Private',
  gateway: null,
  metric: null,
  ipv4: '192.168.1.2',
  firewall: 'allowed',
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
  assert.equal(resolveInterface([wifi, zt], 'zt')?.source, 'saved');
  assert.equal(resolveInterface([wifi, zt], 'zt')?.iface.id, 'zt');
  assert.equal(resolveInterface([wifi], 'zt')?.iface.id, 'wifi');
  assert.equal(resolveInterface([wifi], 'zt')?.source, 'recommended');
  assert.equal(resolveInterface([wifi, zt], null)?.iface.id, 'wifi');
});

test('lectura de Windows: PowerShell 5.1 da objetos sueltos en vez de listas de uno', () => {
  const list = buildInterfaces({
    profiles: [
      { index: 7, alias: 'Wi-Fi', network: 'Casa_5G', category: 'Public' },
      { index: 21, alias: 'ZeroTier One [8056c2e21c]', network: 'Red 3', category: 'Private' },
    ],
    // Una sola dirección por red y una sola ruta: así las devuelve ConvertTo-Json a veces.
    addresses: [
      { index: 7, address: '169.254.10.2' },
      { index: 7, address: '192.168.1.20' },
      { index: 21, address: '10.147.17.4' },
    ],
    adapters: [
      { index: 7, guid: '{W}', description: 'Intel(R) Wi-Fi 6E AX211', hardware: true, virtual: false, media: 'Native 802.11', physicalMedia: 'Native 802.11' },
      // Algunos drivers de VPN dicen ser hardware: el nombre lo delata.
      { index: 21, guid: '{Z}', description: 'ZeroTier Virtual Port', hardware: true, virtual: false, media: '802.3', physicalMedia: 'Unspecified' },
    ],
    routes: { index: 7, gateway: '192.168.1.1', metric: 0 },
    ifMetrics: [
      { index: 7, metric: 35 },
      { index: 21, metric: 5 },
    ],
  });
  const wifi = list.find((i) => i.id === '{W}');
  const zt = list.find((i) => i.id === '{Z}');
  assert.deepEqual(
    { kind: wifi?.kind, hardware: wifi?.hardware, ipv4: wifi?.ipv4, gateway: wifi?.gateway, metric: wifi?.metric, category: wifi?.category },
    { kind: 'wifi', hardware: true, ipv4: '192.168.1.20', gateway: '192.168.1.1', metric: 35, category: 'Public' },
  );
  assert.equal(zt?.hardware, false);
  assert.equal(zt?.gateway, null);
  assert.equal(recommendedInterface(list)?.id, '{W}');
  assert.deepEqual(buildInterfaces({}), []);
});

test('cortafuegos: el bloqueo gana; si no hay reglas de CommandGlass, manda la acción por defecto', () => {
  const fw = [
    { profile: 2, enabled: true, allowByDefault: false },
    { profile: 4, enabled: true, allowByDefault: false },
  ];
  const privateOnly = { allow: true, profiles: 2 };
  // La regla que crea Windows al aceptar su aviso en una red pública.
  const publicToo = { allow: true, profiles: 4 };
  const blockPublic = { allow: false, profiles: 4 };
  assert.equal(firewallVerdict('Private', fw, [privateOnly]), 'allowed');
  assert.equal(firewallVerdict('Public', fw, [privateOnly]), 'blocked');
  assert.equal(firewallVerdict('Public', fw, [privateOnly, publicToo]), 'allowed');
  assert.equal(firewallVerdict('Public', fw, [publicToo, blockPublic]), 'blocked');
  assert.equal(firewallVerdict('Public', [{ profile: 4, enabled: false, allowByDefault: false }], []), 'allowed');
  assert.equal(firewallVerdict('Public', [], [privateOnly]), 'unknown');
});
