import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routerOf, serviceKeys, wifiDevice } from '../src/network.js'

// The same shape as a real Mac's answers.
const WIFI = `<dictionary> {
  ARPResolvedHardwareAddress : F0:09:0d:12:34:56
  ARPResolvedIPAddress : 192.168.68.1
  Addresses : <array> {
    0 : 192.168.68.53
  }
  InterfaceName : en0
  NetworkSignature : IPv4.Router=192.168.68.1;IPv4.RouterHardwareAddress=f0:09:0d:12:34:56
  Router : 192.168.68.1
}
`
const CABLE = WIFI.replace('en0', 'en3').replace('F0:09', 'aa:bb')
const VPN = `<dictionary> {
  Addresses : <array> {
    0 : 10.8.0.2
  }
  InterfaceName : utun4
}
`

test('21. the home network is known by its router', () => {
  assert.equal(routerOf(WIFI, 'en0'), 'f0:09:0d:12:34:56')
  assert.equal(routerOf(VPN + WIFI, 'en0'), 'f0:09:0d:12:34:56', 'also behind a VPN')
  assert.equal(routerOf(CABLE + WIFI, 'en0'), 'f0:09:0d:12:34:56')
  assert.equal(routerOf(CABLE, 'en0'), 'aa:bb:0d:12:34:56', 'with Wi-Fi off, a cable counts')
  assert.equal(routerOf(CABLE, null), 'aa:bb:0d:12:34:56', 'on a Mac without Wi-Fi too')
  assert.equal(routerOf(VPN.replace('Addresses', 'ARPResolvedHardwareAddress : aa:bb:cc:dd:ee:ff\n  Addresses'), 'en0'), null, 'a VPN never does')
  assert.equal(routerOf(WIFI.replace(/.*ARPResolvedHardware.*\n/, ''), 'en0'), null, 'unknown counts as away')
  assert.equal(routerOf('  No such key\n', 'en0'), null)
  assert.equal(routerOf('', 'en0'), null)
})

test('21. macOS lists are read correctly', () => {
  assert.equal(wifiDevice('Hardware Port: Ethernet\nDevice: en3\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: x\n'), 'en0')
  assert.equal(wifiDevice(''), null)
  assert.deepEqual(serviceKeys('  subKey [0] = State:/Network/Service/AB-12/IPv4\n  subKey [1] = State:/Network/Service/utun/IPv4\n'), ['State:/Network/Service/AB-12/IPv4', 'State:/Network/Service/utun/IPv4'])
})
