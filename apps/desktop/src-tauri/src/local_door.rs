//! The local network's door (item 108j, docs/multi-machine.md part 3 and rule R9): a second road to this machine for the
//! person's own desktop, over the network the two share, with no relay and no tailnet. It opens a port on a network the
//! shop's customers may share, so everything here is about how little it does:
//!
//! - It exists only while its own switch is on (`Switch`), after its consent sheet. Off, no door is made and no listener
//!   is asked for; the switch going off closes every socket (`Door::stop`).
//! - It binds only to this machine's private addresses: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fd00::/8 and link-local
//!   (`private_address`), on the one fixed `PORT`. Never `0.0.0.0` or `::`, never loopback (that is the tailnet door's), never
//!   a public address, and never an address of a tunnel (`tunnel_interface`: a VPN's network is not the one this machine
//!   sits on). `bind_set` picks the addresses from what this machine has, and `Door::start_local` checks every one again
//!   before it binds any. It takes a socket only from a private address, and at most 4 waiting from any one address
//!   (`remote_door::source_group`: not a whole IPv6 /64, which every device on the network shares).
//! - It is never announced: no Bonjour, no mDNS, no broadcast, no packet of any kind goes out from here. The machine's
//!   addresses are read from the system's own list (`getifaddrs`) and told to paired desktops only inside the encrypted
//!   channel, in the `road` message (`remote/host.ts`).
//! - It answers only a hello (`remote_door.rs`, which is the door itself), and on this road the hello carries a proof made
//!   from the device's door token and never the token, which would cross the network in the clear: a socket that says
//!   anything else, or nothing for 10 seconds, is shut without a word; at most 8 wait for a hello; a silent device is closed
//!   after three minutes.
//!
//! The page holds the switch and the consent (`remote/state.ts`, as it holds the Tailscale road's); this module is the
//! shell's half, and refuses to open unless it is told the version of the consent sheet that the page shows. That version
//! is a number the page supplies, so the check is a second lock against a page that skipped or outdated its sheet, not a
//! proof that a person read it: what proves the person's choice is the page's own switch and sheet.
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, LazyLock, Mutex};

use serde_json::Value;

use crate::lock::LockOrRecover;
use crate::remote_door::{DeviceEntry, Door, Hellos, HostState};
use crate::remote_door_link::{page_now, page_sink, Attached, Hub, ShellEnv};
use crate::remote_streams::{Sink, Snapshot};

/// The one port the door listens on, on every address: `47100` is the tailnet door's, and this is the next number.
pub const PORT: u16 = 47101;
/// The version of the consent sheet's words the page shows (`remote/state.ts`, `LOCAL_CONSENT_VERSION`); raise both
/// together when the promise those words make changes.
pub const CONSENT_VERSION: u32 = 1;
/// A machine with more private addresses than this is not one a shop has; the rest are left alone.
const ADDRESSES_MAX: usize = 16;

/// Tailscale's IPv6 range, fd7a:115c:a1e0::/48. It sits inside fd00::/8, but it is the tailnet's network and not this
/// machine's own: a door there would be reachable by every device on the tailnet, shared ones included, round the
/// tailnet door's `tailscale serve`, which is the road meant for them.
fn tailnet_address(a: Ipv6Addr) -> bool {
    a.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0]
}

/// Whether `ip` is one of the private addresses R9 allows: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fd00::/8 and
/// link-local (169.254.0.0/16 and fe80::/10). Not the wildcard addresses, not loopback, not carrier-grade NAT (100.64.0.0/10,
/// Tailscale's IPv4 range) nor Tailscale's IPv6 range inside fd00::/8 (`tailnet_address`), not fc00::/8 or the deprecated
/// site-local fec0::/10, and not an IPv4 address written as an IPv6 one.
pub fn private_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [a, b, _, _] = a.octets();
            a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254)
        }
        IpAddr::V6(a) => (a.octets()[0] == 0xfd && !tailnet_address(a)) || a.is_unicast_link_local(),
    }
}

/// Whether `addr` is somewhere the local door may listen: a private address, on its one port.
pub fn local_address(addr: SocketAddr) -> bool {
    addr.port() == PORT && private_address(addr.ip())
}

/// The addresses to listen on, from the ones this machine has: each private one once, on the one port, in the order the
/// system listed them.
///
/// An IPv6 link-local address is left out though it is private. It means something only together with the number of the
/// interface it is on, and that number is this machine's own, so no other computer could dial the address it was told; a
/// door there would be open for nothing. (A direct cable between two computers still has an IPv4 link-local address.)
pub fn bind_set(assigned: &[IpAddr]) -> Vec<SocketAddr> {
    let mut out = Vec::new();
    for ip in assigned {
        let scoped = matches!(ip, IpAddr::V6(a) if a.is_unicast_link_local());
        let addr = SocketAddr::new(*ip, PORT);
        if private_address(*ip) && !scoped && !out.contains(&addr) && out.len() < ADDRESSES_MAX {
            out.push(addr);
        }
    }
    out
}

/// Whether an interface is a tunnel: macOS's `utun` (VPNs, iCloud Private Relay, Tailscale's own app), `ipsec`, `ppp`, `gif`
/// and `stf`, Linux's `tun`, `tap` and `wg`, or a point-to-point link of any name, which is how a tunnel shows itself. Its
/// private addresses are another network's, carried here, and that whole network may reach them; the door is for the
/// network this machine sits on, so it never listens on one. (Tailscale's own ranges are refused by `private_address`
/// whatever the interface.)
pub fn tunnel_interface(name: &str, point_to_point: bool) -> bool {
    const TUNNELS: [&str; 8] = ["utun", "ipsec", "ppp", "gif", "stf", "tun", "tap", "wg"];
    point_to_point || TUNNELS.iter().any(|t| name.starts_with(t))
}

/// Each address of this machine's interfaces that are up, with the interface's name and whether it is point to point, as
/// the system lists them. Reading the list sends nothing. An interface whose name is not text is left out.
#[cfg(unix)]
fn interfaces() -> Vec<(String, bool, IpAddr)> {
    use std::net::Ipv4Addr;
    let mut out = Vec::new();
    // SAFETY: `getifaddrs` fills a linked list that is read only until `freeifaddrs`; the walk holds each link as a `NonNull`,
    // so a null link ends it and is never read (item 202: the check was the loop's condition, which CodeQL's
    // rust/access-invalid-pointer did not see, so it took the null `head` starts as for a pointer read); each entry's name is
    // checked for null before it is read as the NUL-terminated string the system gives, each entry's address for null and
    // for its family before it is read as that family's structure, and nothing is kept from the list afterwards but owned
    // copies.
    unsafe {
        let mut head: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut head) != 0 {
            return out;
        }
        let mut at = std::ptr::NonNull::new(head);
        while let Some(link) = at {
            let entry = link.as_ref();
            let name = if entry.ifa_name.is_null() { None } else { std::ffi::CStr::from_ptr(entry.ifa_name).to_str().ok() };
            let point_to_point = entry.ifa_flags & libc::IFF_POINTOPOINT as u32 != 0;
            if let Some(name) = name.filter(|_| !entry.ifa_addr.is_null() && entry.ifa_flags & libc::IFF_UP as u32 != 0) {
                let ip = match (*entry.ifa_addr).sa_family as i32 {
                    libc::AF_INET => {
                        let a = &*(entry.ifa_addr as *const libc::sockaddr_in);
                        Some(IpAddr::V4(Ipv4Addr::from(a.sin_addr.s_addr.to_ne_bytes())))
                    }
                    libc::AF_INET6 => {
                        let a = &*(entry.ifa_addr as *const libc::sockaddr_in6);
                        Some(IpAddr::V6(Ipv6Addr::from(a.sin6_addr.s6_addr)))
                    }
                    _ => None,
                };
                if let Some(ip) = ip {
                    out.push((name.to_string(), point_to_point, ip));
                }
            }
            at = std::ptr::NonNull::new(entry.ifa_next);
        }
        libc::freeifaddrs(head);
    }
    out
}

/// The addresses the door may choose from: those of this machine's interfaces that are up and are not tunnels.
#[cfg(unix)]
fn assigned() -> Vec<IpAddr> {
    interfaces().into_iter().filter(|(name, point_to_point, _)| !tunnel_interface(name, *point_to_point)).map(|(_, _, ip)| ip).collect()
}

#[cfg(not(unix))]
fn assigned() -> Vec<IpAddr> {
    Vec::new()
}

/// The one local door there may be, and the switch that makes it. Every change goes through the one lock, so a door is
/// closed before the next is made and two never exist.
#[derive(Default)]
struct Switch {
    /// The door, and the addresses it listens on, which a page that attaches to it after a reload is told again.
    door: Mutex<Option<(Door, Vec<String>)>>,
    /// The record of the local hellos taken, kept for as long as the switch (the app's run, for `ROAD`) and handed to every
    /// door it makes, so a hello one door took is refused by the next while it is in time (`remote_door::Nonces`).
    hellos: Hellos,
}

impl Switch {
    /// Turns the door on. `factory` is what makes the listeners, given the switch's record of hellos: it is not called
    /// unless the page named the consent it shows, and an old door is always closed first, so a start that fails leaves no
    /// door at all.
    fn on(&self, consent: u32, factory: impl FnOnce(Hellos) -> Result<(Door, Vec<String>), String>) -> Result<Vec<String>, String> {
        let mut slot = self.door.lock_or_recover();
        // Taking the door runs `Door::stop`: every upgraded, waiting and half-made socket of the old one is shut.
        slot.take();
        if consent != CONSENT_VERSION {
            return Err("the local door needs the person's consent first".into());
        }
        let (door, addresses) = factory(self.hellos.clone())?;
        *slot = Some((door, addresses.clone()));
        Ok(addresses)
    }

    /// Attaches `page` to the running door when it serves `host_id` and the page named the consent it shows: the door a
    /// reload of the page left, whose phones go on. Its addresses and what the page is handed; None with no such door.
    /// `page` is the page the command came from (`remote_door_link::page_now`): a page that has gone since attaches nothing.
    fn attach(&self, consent: u32, host_id: &str, page: u64, sink: Sink) -> Option<(Vec<String>, Snapshot)> {
        if consent != CONSENT_VERSION {
            return None;
        }
        let slot = self.door.lock_or_recover();
        let (door, addresses) = slot.as_ref().filter(|(d, _)| d.serves(host_id, ""))?;
        Some((addresses.clone(), door.hub()?.attach_from(page, sink)?))
    }

    /// Turns it off: every socket the door holds closes, and the port is free again.
    fn off(&self) {
        self.door.lock_or_recover().take();
    }

    fn with<T>(&self, run: impl FnOnce(&Door) -> T) -> Option<T> {
        self.door.lock_or_recover().as_ref().map(|(door, _)| run(door))
    }
}

static ROAD: LazyLock<Switch> = LazyLock::new(Switch::default);

/// At quit: the door closes before the process ends, so no socket of it outlives the app's own switch.
pub fn shutdown() {
    ROAD.off();
}

/// What turning the local road on gives the page: the addresses the door listens on, which the page tells paired desktops
/// inside the channel, and the sessions still open on a door a reload of the page left running, with what waited.
#[derive(serde::Serialize)]
pub struct LocalOn {
    pub addresses: Vec<String>,
    pub attached: Attached,
}

/// The running door's hub, for the page's commands: refused (`closed`) with no door.
fn hub() -> Result<Arc<Hub>, String> {
    ROAD.with(|d| d.hub().cloned()).flatten().ok_or_else(|| crate::remote_channel::word::CLOSED.to_string())
}

/// Main's page began loading another: the door's streams let go of its channel and queue for the next (item 206g).
pub fn detach_page() {
    if let Ok(hub) = hub() {
        hub.detach();
    }
}

/// The switch went off, or a different origin was kept: every stream on the door ends, and the door refuses every hello
/// until the switch is on again.
pub fn end_sessions() {
    if let Ok(hub) = hub() {
        hub.end_all();
    }
}

/// Settings, Sharing and access, the local road switched on after its consent sheet: only from main's page and only while
/// the main switch is on (read now), the door opens on this machine's private addresses, and ends its phones' streams in
/// the shell (`remote_door_link.rs`). A door already running for the same host is the one a reload of the page left: the
/// page attaches to it, and every phone on it goes on. Fails, and opens nothing, with no private address or with no
/// consent.
#[tauri::command]
pub async fn local_door_on(webview: tauri::Webview, host_id: String, consent: u32, on_event: tauri::ipc::Channel<Value>) -> Result<LocalOn, String> {
    // The page this came from, counted before anything waits: a reload meanwhile makes it another's.
    let page = page_now();
    crate::remote_relay::main_only(&webview)?;
    if !crate::remote_keys::gate().is_on() {
        return Err(crate::remote_channel::word::OFF.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if let Some((addresses, attached)) = ROAD.attach(consent, &host_id, page, page_sink(on_event.clone(), page)) {
            return Ok(LocalOn { addresses, attached: attached.into() });
        }
        let hub = Hub::new(Arc::new(ShellEnv));
        // A page that has gone since makes no door either: the page that replaced it asks for its own.
        let attached = hub.attach_from(page, page_sink(on_event, page)).ok_or(crate::remote_channel::word::CLOSED)?;
        let addresses = ROAD.on(consent, |hellos| {
            // Read again under the door's lock: a switch turned off since the command began opens nothing.
            if !crate::remote_keys::gate().is_on() {
                return Err(crate::remote_channel::word::OFF.into());
            }
            let addresses = bind_set(&assigned());
            let door = Door::start_local(&addresses, &host_id, hub.clone(), hellos)?.with_hub(hub.clone());
            Ok((door, addresses.iter().map(ToString::to_string).collect()))
        })?;
        Ok(LocalOn { addresses, attached: attached.into() })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The local road switched off: every socket of the door closes, the ones still waiting for a hello too.
#[tauri::command]
pub async fn local_door_off(webview: tauri::Webview) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(|| ROAD.off()).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn local_door_devices<R: tauri::Runtime>(webview: tauri::Webview<R>, devices: Vec<DeviceEntry>) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(ROAD.with(|d| d.set_devices(&devices)).is_some())
}

#[tauri::command]
pub fn local_door_status<R: tauri::Runtime>(webview: tauri::Webview<R>, state: HostState) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(ROAD.with(|d| d.set_status(state)).is_some())
}

/// One whole message (standard base64) for the desktop whose session `session` is open on `stream`, sealed in the shell.
#[tauri::command]
pub async fn local_door_message(webview: tauri::Webview, stream: u32, session: u64, message: String) -> Result<(), String> {
    crate::remote_relay::main_only(&webview)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = crate::remote_door::from_b64(&message, crate::remote_channel::MAX_MESSAGE_BYTES)?;
        hub()?.page_message(stream, session, &bytes).map_err(String::from)
    })
    .await
    .map_err(|_| crate::remote_channel::word::INVALID.to_string())?
}

/// Ends one stream the page was handed; false for any other.
#[tauri::command]
pub fn local_door_close<R: tauri::Runtime>(webview: tauri::Webview<R>, stream: u32) -> Result<bool, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(hub().is_ok_and(|h| h.page_close(stream)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Item 206g: a page that reloaded attaches to the running door, so its desktops' sessions go on, but only for the same
    /// host and with the consent the page shows; a door that was turned off is made anew.
    #[test]
    fn a_page_that_reloaded_attaches_to_the_running_door_only_for_its_host_and_its_consent() {
        let switch = Switch::default();
        let hub = Hub::new(Arc::new(ShellEnv));
        let door = Door::stand_in_for(hub.clone(), Duration::from_secs(5), Duration::from_secs(60), Hellos::default()).with_hub(hub.clone());
        switch.on(CONSENT_VERSION, |_| Ok((door, vec!["192.168.1.20:47101".into()]))).unwrap();
        let sink = || -> Sink { Box::new(|_| true) };
        assert!(switch.attach(CONSENT_VERSION + 1, &"A".repeat(43), page_now(), sink()).is_none(), "another consent");
        assert!(switch.attach(CONSENT_VERSION, &"B".repeat(43), page_now(), sink()).is_none(), "another host");
        let (addresses, attached) = switch.attach(CONSENT_VERSION, &"A".repeat(43), page_now(), sink()).expect("the same host");
        assert_eq!(addresses, vec!["192.168.1.20:47101".to_string()]);
        assert!(attached.sessions.is_empty());
        switch.off();
        assert!(switch.attach(CONSENT_VERSION, &"A".repeat(43), page_now(), sink()).is_none(), "a door turned off is gone");
    }
    use std::net::TcpStream;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    fn ips(list: &[&str]) -> Vec<IpAddr> {
        list.iter().map(|t| t.parse().unwrap()).collect()
    }

    #[test]
    fn the_filter_takes_exactly_the_private_ranges_and_link_local() {
        let allowed = [
            "10.0.0.0", "10.0.0.1", "10.255.255.255", "172.16.0.0", "172.16.0.1", "172.31.255.255", "192.168.0.0", "192.168.1.20", "192.168.255.255",
            "169.254.0.0", "169.254.1.1", "169.254.255.255", "fd00::", "fd00::1", "fd12:3456:789a::1", "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
            "fe80::", "fe80::1", "febf:ffff::1",
            // the ranges beside Tailscale's own fd7a:115c:a1e0::/48 are still the person's private ones
            "fd7a:115c:a1df:ffff::1", "fd7a:115c:a1e1::1", "fd7a:115d:a1e0::1", "fd79:115c:a1e0::1",
        ];
        for text in allowed {
            assert!(private_address(text.parse().unwrap()), "must allow {text}");
        }
        let refused = [
            // the wildcards and loopback, which the tailnet's door and nothing else may use
            "0.0.0.0", "::", "127.0.0.1", "127.255.255.255", "::1",
            // the ranges beside the private ones
            "9.255.255.255", "11.0.0.0", "172.15.255.255", "172.32.0.0", "192.167.255.255", "192.169.0.0", "169.253.255.255", "169.255.0.0",
            // carrier-grade NAT and fd7a:115c:a1e0::/48 are where Tailscale's own addresses are: the tailnet's, not this machine's
            "100.64.0.1", "100.127.255.255", "fd7a:115c:a1e0::", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0:ab12:4843:cd96:6200:1", "fd7a:115c:a1e0:ffff:ffff:ffff:ffff:ffff",
            // public addresses, IPv4 and IPv6, and the documentation ranges
            "8.8.8.8", "1.1.1.1", "203.0.113.5", "255.255.255.255", "2001:4860:4860::8888", "2001:db8::1", "2a00:1450::1",
            // fc00::/8 is not fd00::/8, fe7f and fec0 are not fe80::/10, and multicast is no address of a machine's
            "fc00::1", "fcff::1", "fe7f::1", "fec0::1", "ff02::1", "ff00::1",
            // an IPv4 address written as an IPv6 one is not read as the IPv4 one it carries
            "::ffff:192.168.1.1", "::ffff:10.0.0.1", "::192.168.1.1",
        ];
        for text in refused {
            assert!(!private_address(text.parse().unwrap()), "must refuse {text}");
        }
    }

    #[test]
    fn an_address_is_local_only_on_the_one_port() {
        for text in ["192.168.1.20:47101", "10.1.2.3:47101", "172.20.0.9:47101", "169.254.8.8:47101", "[fd12::5]:47101", "[fe80::1%4]:47101"] {
            assert!(local_address(text.parse().unwrap()), "must allow {text}");
        }
        for text in ["192.168.1.20:47100", "192.168.1.20:0", "192.168.1.20:80", "192.168.1.20:443", "[fd12::5]:47100", "0.0.0.0:47101", "[::]:47101", "127.0.0.1:47101", "8.8.8.8:47101", "[fd7a:115c:a1e0::1]:47101"] {
            assert!(!local_address(text.parse().unwrap()), "must refuse {text}");
        }
        // the tailnet door's port is not this one, so neither can ever stand in for the other
        assert_ne!(PORT, 47100);
    }

    #[test]
    fn the_bind_set_keeps_the_private_addresses_once_each_and_nothing_else() {
        let machine = ips(&[
            "127.0.0.1", "::1", "192.168.1.20", "0.0.0.0", "::", "8.8.8.8", "10.0.0.5", "fe80::1c4a:2", "fd12:3456::1", "2001:db8::7", "169.254.9.9",
            "192.168.1.20", "100.64.0.9", "172.16.4.4", "fc00::1", "::ffff:10.0.0.1", "fd7a:115c:a1e0:ab12:4843:cd96:6200:1",
        ]);
        let got = bind_set(&machine);
        let want: Vec<SocketAddr> = ["192.168.1.20:47101", "10.0.0.5:47101", "[fd12:3456::1]:47101", "169.254.9.9:47101", "172.16.4.4:47101"].iter().map(|t| t.parse().unwrap()).collect();
        assert_eq!(got, want);
        for addr in &got {
            assert!(local_address(*addr), "{addr}");
        }
        // many addresses are cut off at a count a shop never reaches, and none is public
        let many: Vec<IpAddr> = (1..=60u8).map(|n| IpAddr::from([10, 0, 0, n])).chain(ips(&["8.8.8.8"])).collect();
        assert_eq!(bind_set(&many).len(), ADDRESSES_MAX);
        assert!(bind_set(&ips(&["127.0.0.1", "0.0.0.0", "8.8.8.8"])).is_empty());
    }

    #[test]
    fn whatever_this_machine_has_the_bind_set_is_private_and_on_the_one_port() {
        for addr in bind_set(&assigned()) {
            assert!(local_address(addr), "{addr}");
            assert!(!addr.ip().is_loopback() && !addr.ip().is_unspecified() && !addr.ip().is_multicast(), "{addr}");
        }
    }

    #[test]
    fn no_tunnel_is_a_network_the_door_listens_on() {
        for name in ["utun0", "utun12", "ipsec0", "ppp0", "gif0", "stf0", "tun0", "tap3", "wg0", "wg-home"] {
            assert!(tunnel_interface(name, false), "{name} is a tunnel");
        }
        // a point-to-point link is a tunnel whatever it is called
        assert!(tunnel_interface("en7", true));
        for name in ["en0", "en1", "en10", "bridge100", "eth0", "enp3s0", "wlan0", "wlp2s0", "br0", "awdl0", ""] {
            assert!(!tunnel_interface(name, false), "{name} is not a tunnel");
        }
    }

    /// The walk goes down the whole list the system gives (item 202, the walk over `NonNull` links): it finds the loopback
    /// address every machine the tests run on has up. The list starts with a link-layer entry on macOS and on Linux, which
    /// gives no address, so a walk that stopped at its first link would find nothing.
    #[cfg(unix)]
    #[test]
    fn the_walk_reads_the_whole_list_and_finds_the_loopback_address() {
        let all = interfaces();
        assert!(all.iter().any(|(_, _, ip)| *ip == IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)), "{all:?}");
    }

    /// On this machine as it is: no address of a tunnel is among those the door would choose from, unless another interface
    /// that is not a tunnel has it too.
    #[cfg(unix)]
    #[test]
    fn no_address_of_this_machines_tunnels_is_chosen() {
        let all = interfaces();
        let chosen = assigned();
        for (name, point_to_point, ip) in &all {
            let elsewhere = all.iter().any(|(n, p, i)| i == ip && !tunnel_interface(n, *p));
            if tunnel_interface(name, *point_to_point) && !elsewhere {
                assert!(!chosen.contains(ip), "{ip} of {name}");
            }
        }
    }

    #[test]
    fn off_and_a_missing_consent_never_call_the_listener_factory() {
        let calls = AtomicUsize::new(0);
        let switch = Switch::default();
        // Nothing has turned it on: no door, and the page's calls to it find none.
        assert!(switch.with(|_| ()).is_none());
        switch.off();
        for consent in [0, CONSENT_VERSION + 1, u32::MAX] {
            let refused = switch.on(consent, |_| {
                calls.fetch_add(1, Ordering::SeqCst);
                Err("must not be called".into())
            });
            assert!(refused.is_err());
        }
        assert_eq!(calls.load(Ordering::SeqCst), 0, "the factory made nothing while the switch was off or unconsented");
        assert!(switch.with(|_| ()).is_none());
    }

    /// The review found that the record of hellos lived in each door, so turning the road off and on forgot it. The switch
    /// keeps one for as long as it lives (the app's run, for `ROAD`) and hands that same one to every door it makes; that
    /// doors sharing it refuse each other's hellos is `remote_door.rs`'s test.
    #[test]
    fn every_door_the_switch_makes_is_handed_its_one_record_of_hellos() {
        let switch = Switch::default();
        let mut handed: Vec<Hellos> = Vec::new();
        for _ in 0..3 {
            switch.on(CONSENT_VERSION, |hellos| {
                handed.push(hellos.clone());
                let (door, _heard) = Door::stand_in_with(Duration::from_secs(5), Duration::from_secs(60), hellos);
                Ok((door, vec!["192.168.1.20:47101".into()]))
            }).unwrap();
            switch.off();
        }
        assert_eq!(handed.len(), 3);
        assert!(handed.iter().all(|h| Arc::ptr_eq(h, &switch.hellos)), "a door was handed a record of its own");
    }

    #[test]
    fn a_failed_start_leaves_no_door_and_closes_the_old_one() {
        let switch = Switch::default();
        let (door, _heard) = Door::stand_in(Duration::from_secs(5), Duration::from_secs(60));
        let addr = door.addr();
        switch.on(CONSENT_VERSION, |_| Ok((door, vec!["192.168.1.20:47101".into()]))).unwrap();
        assert!(switch.with(|_| ()).is_some());
        // a second start that fails (no private address) closes the first and leaves nothing running
        assert!(switch.on(CONSENT_VERSION, |_| Err("no private address for the local door".into())).is_err());
        assert!(switch.with(|_| ()).is_none());
        // Closed means nothing accepts a connection any more, and `nothing_listens` waits for that as the next test does. One
        // connect of 300 ms failed on CI's macOS runner (items 204 and 241, 2 Dec 2026): a program another test forks holds a
        // copy of every descriptor this process has until it runs its own, a listener's too, so the old port answered for a
        // moment after the door let go. A door that kept its listener would keep it for good, and still fails this at five
        // seconds.
        assert!(crate::remote_door::nothing_listens(addr), "the old door's port is closed");
    }

    #[test]
    fn turning_the_switch_off_closes_every_socket_and_frees_the_port() {
        use std::io::{Read, Write};
        let switch = Switch::default();
        let (door, _heard) = Door::stand_in(Duration::from_secs(8), Duration::from_secs(60));
        let addr = door.addr();
        let calls = AtomicUsize::new(0);
        let told = switch.on(CONSENT_VERSION, |_| {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok((door, vec!["192.168.1.20:47101".into()]))
        });
        assert_eq!(told.unwrap(), vec!["192.168.1.20:47101".to_string()]);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        // sockets of the kinds the door can hold: bare connections and half-sent upgrades, as many as one address may hold
        // (every one here comes from 127.0.0.1; the door shuts a fifth from one address at once)
        let mut held: Vec<TcpStream> = Vec::new();
        for n in 0..crate::remote_door::PEER_WAITING_MAX {
            let mut socket = TcpStream::connect(addr).unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            if n % 2 == 1 {
                socket.write_all(b"GET /relay").unwrap();
            }
            held.push(socket);
        }
        std::thread::sleep(Duration::from_millis(150));
        switch.off();
        assert!(switch.with(|_| ()).is_none());
        let started = std::time::Instant::now();
        for socket in &mut held {
            let mut byte = [0u8; 1];
            // a closed socket reads end-of-file or a reset at once, never a timeout
            match socket.read(&mut byte) {
                Ok(0) => {}
                Ok(_) => panic!("a closed door said something"),
                Err(e) => assert!(!matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut), "still open: {e}"),
            }
        }
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(crate::remote_door::nothing_listens(addr), "the door still accepts connections after the switch went off");
    }

    /// R9 says the door is never announced: no Bonjour, no mDNS, no broadcast. The shell's code for the road has no way to
    /// do any of those, and no dependency of the crate does it for it. A search of the code is a weak test, which is why
    /// the words are built in pieces (it cannot find itself) and why it fails the day someone writes one of them here.
    #[test]
    fn nothing_here_can_announce_the_machine() {
        let sources = [include_str!("local_door.rs"), include_str!("local_socket.rs"), include_str!("remote_door.rs")];
        let manifest = include_str!("../Cargo.toml").to_lowercase();
        let lock = include_str!("../Cargo.lock").to_lowercase();
        let banned = [
            concat!("Udp", "Socket"),
            concat!("set_", "broadcast"),
            concat!("join_", "multicast"),
            concat!("md", "ns"),
            concat!("bon", "jour"),
            concat!("zero", "conf"),
            concat!("av", "ahi"),
            concat!("dns", "-sd"),
        ];
        for word in banned {
            let word = word.to_lowercase();
            for (i, source) in sources.iter().enumerate() {
                // the code only: these files' comments say what the door never does, in those very words
                let hit = source.lines().any(|line| line.split("//").next().unwrap_or("").to_lowercase().contains(&word));
                assert!(!hit, "the code of source {i} uses {word}");
            }
            assert!(!manifest.contains(&word), "Cargo.toml names {word}");
            assert!(!lock.contains(&word), "Cargo.lock holds a package called {word}");
        }
    }
}
