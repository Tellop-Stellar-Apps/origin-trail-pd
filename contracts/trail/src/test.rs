extern crate std;

use std::{format, string::String as Words, vec, vec::Vec as List};

use super::*;
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, Deployer as _, EnvTestConfig, Events as _,
        Ledger as _, MockAuth, MockAuthInvoke,
    },
    xdr::{self, WriteXdr as _},
    Event as _, IntoVal, InvokeError, TryFromVal, Val,
};

/// The test network's own numbers on 2026-12-24.
const NOW: u64 = 1_798_100_000;
const LEDGER: u32 = 6_415_122;

/// OpenZeppelin's own number for a wallet without the role.
const NO_ROLE: u32 = 2000;

const GROUP: &str = "Olive Hill Makers";

/// A list with no number in it.
const NONE: [u32; 0] = [];

/// A test environment with the test network's clock and lives, that writes no snapshot files.
fn new_env() -> Env {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().with_mut(|ledger| {
        ledger.timestamp = NOW;
        ledger.sequence_number = LEDGER;
        ledger.max_entry_ttl = 180 * DAY;
        ledger.min_persistent_entry_ttl = 7 * DAY;
        ledger.min_temp_entry_ttl = DAY;
    });
    e
}

struct Group {
    e: Env,
    trail: OriginTrailClient<'static>,
    owner: Address,
}

/// A published group. Nobody has signed anything: a constructor that asked for a signature fails here, as at publish.
fn unsigned_group() -> Group {
    let e = new_env();
    let owner = Address::generate(&e);
    let name = String::from_str(&e, GROUP);
    let values = OriginTrailArgs::__constructor(&owner, &name);
    let id = e.register(OriginTrail, values);
    Group {
        trail: OriginTrailClient::new(&e, &id),
        e,
        owner,
    }
}

/// A published group, where every signature is there.
fn group() -> Group {
    let g = unsigned_group();
    g.e.mock_all_auths();
    g
}

impl Group {
    fn text(&self, words: &str) -> String {
        String::from_str(&self.e, words)
    }
    /// A new wallet that is allowed under this name, in "<name>'s place".
    fn maker(&self, name: &str) -> Address {
        let wallet = Address::generate(&self.e);
        self.allow(&wallet, name);
        wallet
    }
    fn allow(&self, wallet: &Address, name: &str) {
        let place = self.text(&format!("{name}'s place"));
        self.trail.allow(wallet, &self.text(name), &place);
    }
    fn known(&self, wallet: &Address, name: &str, place: &str) -> Maker {
        Maker {
            wallet: wallet.clone(),
            name: self.text(name),
            place: self.text(place),
        }
    }
    /// Starts a product under the next number, so that the first one here is 1.
    fn start(&self, by: &Address) -> u32 {
        let number = self.trail.overview().product_count + 1;
        self.start_as(by, number);
        number
    }
    fn start_as(&self, by: &Address, number: u32) {
        assert_eq!(self.try_start(by, number), Ok(()));
    }
    fn try_start(&self, by: &Address, number: u32) -> Answer {
        let (name, place) = (self.text("Olive oil"), self.text("Ayvalık"));
        let first = Kind::Grown;
        let started =
            self.trail
                .try_start_product(by, &number, &name, &first, &place, &self.text(""));
        refused(started)
    }
    fn try_stop(&self, by: &Address, product: u32, kind: Kind) -> Answer {
        let (place, note) = (self.text("Izmir"), self.text(""));
        refused(self.trail.try_add_stop(by, &product, &kind, &place, &note))
    }
    fn try_hand_over(&self, by: &Address, product: u32, to: &Address) -> Answer {
        refused(self.trail.try_hand_over(by, &product, to))
    }
    fn try_rescue(&self, product: u32, to: &Address) -> Answer {
        refused(self.trail.try_rescue(&product, to))
    }
    /// Adds ordinary stops until the trail has `count`.
    fn fill(&self, by: &Address, product: u32, count: u32) {
        for _ in self.at(product).stop_count..count {
            assert_eq!(self.try_stop(by, product, Kind::Stored), Ok(()));
        }
    }
    fn at(&self, product: u32) -> Product {
        self.trail.product(&product).unwrap()
    }
    /// Everything a refused call must leave as it was.
    fn all(&self) -> (Overview, List<Maker>, List<Product>, List<Stop>) {
        let products: List<_> = self.trail.products(&0, &20).iter().collect();
        let stops = products.iter().flat_map(|p| self.trail.stops(&p.number));
        let stops = stops.collect();
        let makers = self.trail.makers().iter().collect();
        (self.trail.overview(), makers, products, stops)
    }
}

/// Why a call was refused.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Refused {
    /// By this contract, with its own number.
    Trail(Error),
    /// By OpenZeppelin's roles, with their number.
    Roles(u32),
    /// By the network: somebody did not sign, or there is no such call.
    Other,
}

type Answer = Result<(), Refused>;

fn refused<T: core::fmt::Debug, C: core::fmt::Debug>(
    answer: Result<Result<T, C>, Result<Error, InvokeError>>,
) -> Answer {
    match answer {
        Ok(_) => Ok(()),
        Err(Ok(error)) => Err(Refused::Trail(error)),
        Err(Err(InvokeError::Contract(number))) => Err(Refused::Roles(number)),
        Err(Err(InvokeError::Abort)) => Err(Refused::Other),
    }
}

fn no(error: Error) -> Answer {
    Err(Refused::Trail(error))
}

// ---- The ordinary path ----

#[test]
fn a_jar_of_olive_oil_goes_from_the_grove_to_the_shelf() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    g.trail.start_product(
        &ada,
        &1,
        &g.text("Olive oil, jar 12"),
        &Kind::Grown,
        &g.text("Ayvalık"),
        &g.text("Picked by hand"),
    );
    g.e.ledger().set_timestamp(NOW + 60);
    g.trail.hand_over(&ada, &1, &bo);
    g.e.ledger().set_timestamp(NOW + 120);
    let (shelf, empty) = (g.text("Market hall, Izmir"), g.text(""));
    g.trail.add_stop(&bo, &1, &Kind::Sold, &shelf, &empty);

    let ada = g.known(&ada, "Ada", "Ada's place");
    let bo = g.known(&bo, "Bo", "Bo's place");
    let nobody = || Vec::new(&g.e);
    let stops = [
        Stop {
            kind: Kind::Grown,
            by: ada.clone(),
            to: nobody(),
            place: g.text("Ayvalık"),
            note: g.text("Picked by hand"),
            time: NOW,
        },
        Stop {
            kind: Kind::HandedOver,
            by: ada,
            to: Vec::from_array(&g.e, [bo.clone()]),
            place: empty.clone(),
            note: empty.clone(),
            time: NOW + 60,
        },
        Stop {
            kind: Kind::Sold,
            by: bo.clone(),
            to: nobody(),
            place: shelf,
            note: empty,
            time: NOW + 120,
        },
    ];
    assert_eq!(g.trail.stops(&1), Vec::from_array(&g.e, stops));
    let product = Product {
        number: 1,
        before: 0,
        name: g.text("Olive oil, jar 12"),
        holder: bo.wallet,
        stop_count: 3,
        closed: true,
    };
    assert_eq!(g.trail.product(&1), Some(product));
    let overview = Overview {
        organizer: g.owner.clone(),
        group_name: g.text(GROUP),
        maker_count: 2,
        product_count: 1,
        newest: 1,
    };
    assert_eq!(g.trail.overview(), overview);
}

#[test]
fn the_same_call_again_is_a_new_step_or_is_refused() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    assert_eq!((g.start(&ada), g.start(&ada)), (1, 2));
    g.fill(&ada, 1, 3);
    assert_eq!(g.at(1).stop_count, 3);
    assert_eq!(g.try_hand_over(&ada, 1, &bo), Ok(()));
    let after = g.all();
    assert_eq!(g.try_hand_over(&ada, 1, &bo), no(Error::NotYourProduct));
    // To allow a maker again under the same name changes nothing.
    g.allow(&ada, "Ada");
    assert_eq!(g.all(), after);
}

// ---- Who may write ----

#[test]
fn only_the_maker_who_holds_the_product_writes() {
    let g = group();
    let (ada, bo, stranger) = (g.maker("Ada"), g.maker("Bo"), Address::generate(&g.e));
    g.start(&ada);
    let before = g.all();
    // The organizer has no maker role of its own.
    for outsider in [&stranger, &g.owner] {
        assert_eq!(
            g.try_stop(outsider, 1, Kind::Sent),
            Err(Refused::Roles(NO_ROLE))
        );
        assert_eq!(
            g.try_hand_over(outsider, 1, &bo),
            Err(Refused::Roles(NO_ROLE))
        );
        assert_eq!(g.try_start(outsider, 2), Err(Refused::Roles(NO_ROLE)));
    }
    assert_eq!(g.try_stop(&bo, 1, Kind::Sent), no(Error::NotYourProduct));
    assert_eq!(g.try_hand_over(&bo, 1, &bo), no(Error::NotYourProduct));
    assert_eq!(g.try_hand_over(&ada, 1, &ada), no(Error::AlreadyYours));
    assert_eq!(g.try_hand_over(&ada, 1, &stranger), no(Error::NotAMaker));
    assert_eq!(g.try_stop(&ada, 2, Kind::Sent), no(Error::NoSuchProduct));
    assert_eq!(g.try_stop(&ada, 0, Kind::Sent), no(Error::NoSuchProduct));
    assert_eq!(g.try_hand_over(&ada, 2, &bo), no(Error::NoSuchProduct));
    assert_eq!(g.all(), before);

    // The organizer as a maker: only once allowed, by name, like everybody else.
    g.allow(&g.owner, "Olive Hill mill");
    assert_eq!(
        g.try_stop(&g.owner, 1, Kind::Sent),
        no(Error::NotYourProduct)
    );
    assert_eq!(g.try_hand_over(&ada, 1, &g.owner), Ok(()));
    assert_eq!(g.try_stop(&g.owner, 1, Kind::Made), Ok(()));
    let last = g.trail.stops(&1).last().unwrap();
    assert_eq!(last.by.name, g.text("Olive Hill mill"));
}

#[test]
fn a_wallet_that_lost_the_role_writes_nothing_and_its_stops_stay() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    g.start(&ada);
    let stops = g.trail.stops(&1);
    g.trail.stop_allowing(&ada);
    assert_eq!(g.trail.makers().len(), 1);
    assert_eq!(
        g.try_stop(&ada, 1, Kind::Sold),
        Err(Refused::Roles(NO_ROLE))
    );
    assert_eq!(g.try_hand_over(&ada, 1, &bo), Err(Refused::Roles(NO_ROLE)));
    assert_eq!((g.trail.stops(&1), g.at(1).holder), (stops, ada.clone()));
    assert_eq!(
        refused(g.trail.try_stop_allowing(&ada)),
        no(Error::NotAMaker)
    );
    // Nobody can hand a product to it either.
    g.start(&bo);
    assert_eq!(g.try_hand_over(&bo, 2, &ada), no(Error::NotAMaker));
    // Allowed again, it goes on where it was.
    g.allow(&ada, "Ada");
    assert_eq!(g.try_stop(&ada, 1, Kind::Sold), Ok(()));
}

/// Each change asks for one signature, of the right wallet, for exactly this call.
#[test]
fn each_change_needs_the_signature_of_the_one_who_acts() {
    let calls = |g: &Group, ada: &Address, bo: &Address, cem: &Address| {
        let e = &g.e;
        let (name, place, note) = (g.text("Oil"), g.text("Izmir"), g.text(""));
        let owner = &g.owner;
        [
            (owner, "allow", (cem, &name, &place).into_val(e)),
            (owner, "stop_allowing", (bo,).into_val(e)),
            (
                ada,
                "start_product",
                (ada, 3_u32, &name, Kind::Made, &place, &note).into_val(e),
            ),
            (
                ada,
                "add_stop",
                (ada, 1_u32, Kind::Sent, &place, &note).into_val(e),
            ),
            (ada, "hand_over", (ada, 1_u32, bo).into_val(e)),
            (owner, "rescue", (2_u32, bo).into_val(e)),
        ]
        .map(|(who, name, args): (_, _, Vec<Val>)| (who.clone(), name, args))
    };
    for at in 0..6 {
        for signs in [true, false] {
            let g = group();
            let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
            let (cem, gone) = (Address::generate(&g.e), g.maker("Deniz"));
            g.start(&ada);
            g.start(&gone);
            g.trail.stop_allowing(&gone);
            let (who, name, args) = calls(&g, &ada, &bo, &cem)[at].clone();
            // Otherwise somebody else agrees to the very same call.
            let signer = if signs { who } else { bo.clone() };
            let invoke = MockAuthInvoke {
                contract: &g.trail.address,
                fn_name: name,
                args: args.clone(),
                sub_invokes: &[],
            };
            g.e.mock_auths(&[MockAuth {
                address: &signer,
                invoke: &invoke,
            }]);
            let call = Symbol::new(&g.e, name);
            let answer =
                g.e.try_invoke_contract::<Val, Error>(&g.trail.address, &call, args);
            assert_eq!(answer.is_ok(), signs, "{name}");
        }
    }
}

/// The calls that OpenZeppelin's own `AccessControl` trait would add. Here everybody signs everything, and still none answers.
#[test]
fn no_role_and_no_organizer_moves_in_another_way() {
    let g = group();
    let (ada, stranger) = (g.maker("Ada"), Address::generate(&g.e));
    let (e, owner) = (&g.e, &g.owner);
    let before = g.all();
    let calls: [(&str, Vec<Val>); 8] = [
        ("grant_role", (&stranger, MAKER, owner).into_val(e)),
        ("revoke_role", (&ada, MAKER, owner).into_val(e)),
        ("renounce_role", (MAKER, &ada).into_val(e)),
        ("set_role_admin", (MAKER, MAKER).into_val(e)),
        ("transfer_admin_role", (&stranger, LEDGER + 9).into_val(e)),
        ("accept_admin_transfer", ().into_val(e)),
        ("renounce_admin", ().into_val(e)),
        ("__constructor", (&stranger, g.text("Mine")).into_val(e)),
    ];
    for (name, args) in calls {
        let call = Symbol::new(e, name);
        let answer = e.try_invoke_contract::<Val, InvokeError>(&g.trail.address, &call, args);
        assert!(answer.is_err(), "{name} answered");
    }
    assert_eq!(g.all(), before);
}

// ---- What a stop keeps ----

#[test]
fn a_new_name_changes_no_stop_that_is_written() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    g.start(&ada);
    g.trail.hand_over(&ada, &1, &bo);
    let before = g.trail.stops(&1);
    g.trail.allow(&bo, &g.text("Bo & Sons"), &g.text("Bursa"));
    g.trail.allow(&ada, &g.text("Ada Farm"), &g.text("Edremit"));
    assert_eq!(g.trail.stops(&1), before);
    assert_eq!(g.trail.overview().maker_count, 2);
    let makers: List<_> = g.trail.makers().iter().collect();
    let bo_now = g.known(&bo, "Bo & Sons", "Bursa");
    assert_eq!(
        makers,
        vec![g.known(&ada, "Ada Farm", "Edremit"), bo_now.clone()]
    );
    // The next stop has the new name.
    assert_eq!(g.try_stop(&bo, 1, Kind::Packed), Ok(()));
    assert_eq!(g.trail.stops(&1).last().unwrap().by, bo_now);
}

#[test]
fn every_text_has_its_longest_length_in_bytes() {
    let g = group();
    let ada = g.maker("Ada");
    g.start(&ada);
    // The shortest is 1 byte, or 0 for a note. The last text has two bytes for each letter.
    let texts = |most: usize| {
        let long = |bytes: usize| g.text(&"x".repeat(bytes));
        [
            (long(0), false),
            (long(1), true),
            (long(most), true),
            (long(most + 1), false),
            (g.text(&"ş".repeat(most / 2)), true),
            (g.text(&"ş".repeat(most / 2 + 1)), false),
        ]
    };
    let (word, empty) = (g.text("Izmir"), g.text(""));
    let answer = |right: bool, error: Error| if right { Ok(()) } else { no(error) };
    let start = |name: &String, place: &String, note: &String| {
        let number = g.trail.overview().product_count + 1;
        refused(
            g.trail
                .try_start_product(&ada, &number, name, &Kind::Made, place, note),
        )
    };
    let stop = |place: &String, note: &String| {
        refused(g.trail.try_add_stop(&ada, &1, &Kind::Made, place, note))
    };
    for (text, right) in texts(40) {
        let named = refused(g.trail.try_allow(&ada, &text, &word));
        assert_eq!(named, answer(right, Error::MakerNameOutOfRange));
        let placed = refused(g.trail.try_allow(&ada, &word, &text));
        assert_eq!(placed, answer(right, Error::PlaceOutOfRange));
        let expected = answer(right, Error::PlaceOutOfRange);
        assert_eq!(stop(&text, &empty), expected);
        assert_eq!(start(&word, &text, &empty), expected);
    }
    for (text, right) in texts(60) {
        let expected = answer(right, Error::ProductNameOutOfRange);
        assert_eq!(start(&text, &word, &empty), expected);
    }
    for (text, right) in texts(120) {
        let expected = answer(right || text.is_empty(), Error::NoteTooLong);
        assert_eq!(stop(&word, &text), expected);
        assert_eq!(start(&word, &word, &text), expected);
    }
}

#[test]
fn a_maker_cannot_write_a_kind_that_is_not_theirs() {
    let g = group();
    let ada = g.maker("Ada");
    g.start(&ada);
    let before = g.all();
    let start = |kind: Kind| {
        let number = g.trail.overview().product_count + 1;
        let (name, place) = (g.text("Oil"), g.text("Izmir"));
        refused(
            g.trail
                .try_start_product(&ada, &number, &name, &kind, &place, &g.text("")),
        )
    };
    for kind in [Kind::HandedOver, Kind::Rescued] {
        assert_eq!(g.try_stop(&ada, 1, kind), no(Error::KindNotAllowed));
        assert_eq!(start(kind), no(Error::KindNotAllowed));
    }
    assert_eq!(start(Kind::Sold), no(Error::KindNotAllowed));
    // A number that is no kind at all is refused too, by the network and with no number.
    let args = (&ada, 1_u32, 8_u32, g.text("Izmir"), g.text("")).into_val(&g.e);
    let call = Symbol::new(&g.e, "add_stop");
    let answer =
        g.e.try_invoke_contract::<Val, InvokeError>(&g.trail.address, &call, args);
    assert_eq!(answer.unwrap_err(), Ok(InvokeError::Abort));
    assert_eq!(g.all(), before);
    for kind in [
        Kind::Grown,
        Kind::Made,
        Kind::Packed,
        Kind::Stored,
        Kind::Sent,
    ] {
        assert_eq!(g.try_stop(&ada, 1, kind), Ok(()));
        assert_eq!(start(kind), Ok(()));
    }
    assert_eq!(g.try_stop(&ada, 1, Kind::Sold), Ok(()));
}

// ---- The end of a trail ----

#[test]
fn after_sold_nobody_writes() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    g.start(&ada);
    assert_eq!(g.try_stop(&ada, 1, Kind::Sold), Ok(()));
    let before = g.all();
    for kind in [Kind::Sent, Kind::Sold] {
        assert_eq!(g.try_stop(&ada, 1, kind), no(Error::TrailClosed));
        assert_eq!(g.try_stop(&bo, 1, kind), no(Error::TrailClosed));
    }
    assert_eq!(g.try_hand_over(&ada, 1, &bo), no(Error::TrailClosed));
    assert_eq!(g.try_rescue(1, &bo), no(Error::TrailClosed));
    assert_eq!(g.all(), before);
    g.trail.stop_allowing(&ada);
    assert_eq!(g.try_rescue(1, &bo), no(Error::TrailClosed));
}

/// The last three places are kept for a hand over, a rescue and "sold", in this order.
#[test]
fn a_long_trail_can_still_be_handed_over_rescued_and_closed() {
    let g = group();
    let (ada, bo, cem) = (g.maker("Ada"), g.maker("Bo"), g.maker("Cem"));
    g.start(&ada);
    g.fill(&ada, 1, 27);
    for kind in [
        Kind::Grown,
        Kind::Made,
        Kind::Packed,
        Kind::Stored,
        Kind::Sent,
    ] {
        assert_eq!(g.try_stop(&ada, 1, kind), no(Error::NoRoomLeft));
    }
    assert_eq!(g.try_hand_over(&ada, 1, &bo), Ok(()));
    assert_eq!(g.at(1).stop_count, 28);
    assert_eq!(g.try_stop(&bo, 1, Kind::Sent), no(Error::NoRoomLeft));
    assert_eq!(g.try_hand_over(&bo, 1, &ada), no(Error::NoRoomLeft));
    g.trail.stop_allowing(&bo);
    assert_eq!(g.try_rescue(1, &cem), Ok(()));
    assert_eq!(g.at(1).stop_count, 29);
    // A second rescue has no place: the organizer allows that wallet again.
    g.trail.stop_allowing(&cem);
    assert_eq!(g.try_rescue(1, &ada), no(Error::NoRoomLeft));
    g.allow(&cem, "Cem");
    assert_eq!(g.try_hand_over(&cem, 1, &ada), no(Error::NoRoomLeft));
    assert_eq!(g.try_stop(&cem, 1, Kind::Sent), no(Error::NoRoomLeft));
    assert_eq!(g.try_stop(&cem, 1, Kind::Sold), Ok(()));
    assert_eq!((g.at(1).stop_count, g.at(1).closed), (30, true));
    assert_eq!(g.trail.stops(&1).len(), 30);
}

// ---- The organizer ----

#[test]
fn a_product_is_rescued_only_from_a_wallet_that_lost_the_role() {
    let g = group();
    let (ada, bo, stranger) = (g.maker("Ada"), g.maker("Bo"), Address::generate(&g.e));
    g.start(&ada);
    let before = g.all();
    assert_eq!(g.try_rescue(1, &bo), no(Error::HolderStillAllowed));
    assert_eq!(g.try_rescue(2, &bo), no(Error::NoSuchProduct));
    assert_eq!(g.all(), before);
    g.trail.stop_allowing(&ada);
    assert_eq!(g.try_rescue(1, &stranger), no(Error::NotAMaker));
    assert_eq!(g.try_rescue(1, &ada), no(Error::NotAMaker));
    assert_eq!(g.try_rescue(1, &bo), Ok(()));
    // The trail names the organizer's wallet, the group, and the new holder.
    let rescue = Stop {
        kind: Kind::Rescued,
        by: g.known(&g.owner, GROUP, ""),
        to: Vec::from_array(&g.e, [g.known(&bo, "Bo", "Bo's place")]),
        place: g.text(""),
        note: g.text(""),
        time: NOW,
    };
    assert_eq!(g.trail.stops(&1).last(), Some(rescue));
    assert_eq!(g.at(1).holder, bo);
    assert_eq!(g.try_rescue(1, &bo), no(Error::HolderStillAllowed));
    assert_eq!(g.try_stop(&bo, 1, Kind::Sold), Ok(()));
}

#[test]
fn the_group_has_at_most_thirty_makers() {
    let g = group();
    let wallets: List<_> = (1..=30).map(|at| g.maker(&format!("Maker {at}"))).collect();
    let late = Address::generate(&g.e);
    let name = g.text("Late");
    let answer = || refused(g.trail.try_allow(&late, &name, &name));
    assert_eq!(answer(), no(Error::TooManyMakers));
    assert_eq!(g.trail.overview().maker_count, 30);
    assert_eq!(g.trail.makers().len(), 30);
    // A new name needs no new place.
    g.allow(&wallets[0], "Maker one");
    g.trail.stop_allowing(&wallets[4]);
    assert_eq!(g.trail.makers().len(), 29);
    assert_eq!(answer(), Ok(()));
    let listed: List<_> = g.trail.makers().iter().map(|maker| maker.wallet).collect();
    assert!(listed.contains(&late) && !listed.contains(&wallets[4]));
}

// ---- Any order of calls ----

/// A small generator of numbers with a fixed seed, so a run is the same every time.
struct Numbers(u64);

impl Numbers {
    fn below(&mut self, most: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % most as u64) as usize
    }
}

/// What the trail must be, kept apart from the contract: each product's holder and its stops (kind, writer, writer's name).
#[derive(Default)]
struct Count {
    /// The name of each wallet that is allowed; the last wallet is the organizer.
    names: List<Option<Words>>,
    products: List<(usize, List<(Kind, usize, Words)>)>,
}

impl Count {
    fn open(&self, product: usize) -> Result<usize, Refused> {
        let (holder, stops) = product
            .checked_sub(1)
            .and_then(|at| self.products.get(at))
            .ok_or(Refused::Trail(Error::NoSuchProduct))?;
        if stops.last().unwrap().0 == Kind::Sold {
            return Err(Refused::Trail(Error::TrailClosed));
        }
        Ok(*holder)
    }
    fn write(&mut self, product: usize, kind: Kind, by: usize, name: Words) -> Answer {
        let stops = &mut self.products[product - 1].1;
        let kept = match kind {
            Kind::Sold => 0,
            Kind::Rescued => 1,
            Kind::HandedOver => 2,
            _ => 3,
        };
        if stops.len() + kept >= 30 {
            return no(Error::NoRoomLeft);
        }
        stops.push((kind, by, name));
        Ok(())
    }
    fn step(&mut self, by: usize, product: usize, kind: Kind, to: usize) -> Answer {
        let organizer = self.names.len() - 1;
        let handed = matches!(kind, Kind::HandedOver);
        let writer = if kind == Kind::Rescued {
            if self.names[self.open(product)?].is_some() {
                return no(Error::HolderStillAllowed);
            }
            (organizer, GROUP.into())
        } else {
            let name = self.names[by].clone().ok_or(Refused::Roles(NO_ROLE))?;
            if self.open(product)? != by {
                return no(Error::NotYourProduct);
            }
            if handed && to == by {
                return no(Error::AlreadyYours);
            }
            (by, name)
        };
        let moves = handed || kind == Kind::Rescued;
        if moves && self.names[to].is_none() {
            return no(Error::NotAMaker);
        }
        self.write(product, kind, writer.0, writer.1)?;
        if moves {
            self.products[product - 1].0 = to;
        }
        Ok(())
    }
}

#[test]
fn any_order_of_calls_keeps_every_trail_whole() {
    const KINDS: [Kind; 5] = [
        Kind::Grown,
        Kind::Made,
        Kind::Packed,
        Kind::Stored,
        Kind::Sent,
    ];
    let mut met = List::new();
    let mut longest = 0;
    for seed in 1..=6 {
        let mut numbers = Numbers(seed * 7_919);
        let g = group();
        let mut wallets: List<_> = (0..4).map(|_| Address::generate(&g.e)).collect();
        wallets.push(g.owner.clone());
        let mut count = Count::default();
        count.names.resize(5, None);
        for step in 0..800 {
            let by = numbers.below(5);
            let to = numbers.below(5);
            let product = numbers.below(count.products.len() + 2);
            // Most of the time it is the holder who acts.
            let by = match count.open(product) {
                Ok(holder) if numbers.below(4) > 0 => holder,
                _ => by,
            };
            let (who, number) = (&wallets[by], product as u32);
            let (answer, expected) = match numbers.below(60) {
                0..=5 => {
                    let name = format!("Name {step}");
                    g.allow(who, &name);
                    count.names[by] = Some(name);
                    (Ok(()), Ok(()))
                }
                6..=7 => {
                    let expected = match count.names[by].take() {
                        Some(_) => Ok(()),
                        None => no(Error::NotAMaker),
                    };
                    (refused(g.trail.try_stop_allowing(who)), expected)
                }
                // Few products, so that trails get long.
                8 if count.products.len() < 4 => {
                    let next = count.products.len() as u32 + 1;
                    let expected = match count.names[by].clone() {
                        Some(name) => {
                            count.products.push((by, vec![(Kind::Grown, by, name)]));
                            Ok(())
                        }
                        None => Err(Refused::Roles(NO_ROLE)),
                    };
                    (g.try_start(who, next), expected)
                }
                9 => (
                    g.try_stop(who, number, Kind::Sold),
                    count.step(by, product, Kind::Sold, to),
                ),
                10..=17 => (
                    g.try_hand_over(who, number, &wallets[to]),
                    count.step(by, product, Kind::HandedOver, to),
                ),
                18..=27 => (
                    g.try_rescue(number, &wallets[to]),
                    count.step(by, product, Kind::Rescued, to),
                ),
                other => {
                    let kind = KINDS[other % 5];
                    (
                        g.try_stop(who, number, kind),
                        count.step(by, product, kind, to),
                    )
                }
            };
            assert_eq!(answer, expected, "seed {seed}, step {step}");
            if !met.contains(&answer) {
                met.push(answer);
            }
        }
        assert_eq!(
            g.trail.overview().product_count as usize,
            count.products.len()
        );
        for (at, (holder, stops)) in count.products.iter().enumerate() {
            let number = at as u32 + 1;
            let product = g.at(number);
            assert_eq!(product.holder, wallets[*holder]);
            assert_eq!(product.stop_count as usize, stops.len());
            assert_eq!(product.closed, stops.last().unwrap().0 == Kind::Sold);
            // Full and open at once would be a trail that nobody can end.
            assert!(product.closed || stops.len() < 30);
            longest = longest.max(stops.len());
            let written = g.trail.stops(&number).iter();
            let written: List<_> = written
                .map(|stop| (stop.kind, stop.by.wallet, stop.by.name))
                .collect();
            let expected: List<_> = stops
                .iter()
                .map(|(kind, by, name)| (*kind, wallets[*by].clone(), g.text(name)))
                .collect();
            assert_eq!(written, expected);
        }
    }
    assert!(longest >= 29, "the longest trail had {longest} stops");
    for error in [
        Error::NotAMaker,
        Error::NoSuchProduct,
        Error::NotYourProduct,
        Error::TrailClosed,
        Error::NoRoomLeft,
        Error::AlreadyYours,
        Error::HolderStillAllowed,
    ] {
        assert!(met.contains(&no(error)), "{error:?} was never met");
    }
}

// ---- Readings, sizes and events ----

#[test]
fn products_are_listed_newest_first_twenty_at_a_time() {
    let g = group();
    let ada = g.maker("Ada");
    let listed = |before: u32, most: u32| -> List<u32> {
        let products = g.trail.products(&before, &most);
        products.iter().map(|product| product.number).collect()
    };
    assert_eq!(listed(0, 20), NONE);
    for _ in 1..=23 {
        g.start(&ada);
    }
    assert_eq!(listed(0, 20), (4..=23).rev().collect::<List<_>>());
    assert_eq!(listed(0, 19).len(), 19);
    assert_eq!(listed(0, u32::MAX), listed(0, 20));
    assert_eq!(listed(0, 0), NONE);
    assert_eq!(listed(4, 20), [3, 2, 1]);
    assert_eq!(listed(1, 20), NONE);
    assert_eq!(listed(u32::MAX, 1), NONE);
    assert_eq!(g.trail.product(&24), None);
    assert_eq!(g.trail.product(&0), None);
    assert_eq!(g.trail.stops(&24).len(), 0);
}

#[test]
fn a_product_has_a_number_that_no_other_has() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    for number in [4_207, 1, MOST_NUMBER, 300] {
        g.start_as(&ada, number);
    }
    let before = g.all();
    for taken in [1, 300, 4_207, MOST_NUMBER] {
        assert_eq!(g.try_start(&bo, taken), no(Error::NumberTaken));
    }
    for wrong in [0, MOST_NUMBER + 1, u32::MAX] {
        assert_eq!(g.try_start(&bo, wrong), no(Error::NumberOutOfRange));
    }
    assert_eq!(g.all(), before);
    let overview = g.trail.overview();
    assert_eq!((overview.product_count, overview.newest), (4, 300));
    // The order is the order they were started in, whatever their numbers are.
    let listed = |before: u32, most: u32| -> List<u32> {
        let products = g.trail.products(&before, &most);
        products.iter().map(|product| product.number).collect()
    };
    assert_eq!(listed(0, 20), [300, MOST_NUMBER, 1, 4_207]);
    assert_eq!(listed(MOST_NUMBER, 1), [1]);
    assert_eq!(listed(4_207, 20), NONE);
    assert_eq!(listed(5, 20), NONE);
}

/// The records a call writes, how long each is then, and how much the network counts for the whole call.
fn written(g: &Group, call: impl Fn(&Group)) -> (List<(xdr::LedgerKey, usize)>, [u32; 4]) {
    let stored = || g.e.host().get_stored_entries().unwrap();
    let before = stored();
    call(g);
    let used = g.e.cost_estimate().resources();
    let length = |entry: &xdr::LedgerEntry| entry.to_xdr(xdr::Limits::none()).unwrap().len();
    // The test host keeps each signature under a number of its own: that record is not the contract's.
    let signature = |key: &xdr::LedgerKey| matches!(key, xdr::LedgerKey::ContractData(data) if matches!(data.key, xdr::ScVal::LedgerKeyNonce(_)));
    let changed = stored()
        .into_iter()
        .filter(|now| !before.contains(now) && !signature(&now.0));
    (
        changed
            .map(|(key, now)| ((*key).clone(), now.map_or(0, |(entry, _)| length(&entry))))
            .collect(),
        [
            used.disk_read_entries,
            used.memory_read_entries,
            used.write_entries,
            used.write_bytes,
        ],
    )
}

/// The network lets a change touch only the records that its trial run named, and write no more bytes than it did.
/// A wallet's window can stay open for minutes, so a product started after others must need what its trial run needed.
#[test]
fn a_product_started_after_others_needs_no_more_than_its_trial_run_named() {
    let make = || {
        let g = group();
        let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
        g.start(&bo);
        g.start(&ada);
        (g, ada, bo)
    };
    let (tried, ada, _) = make();
    let named = written(&tried, |g| g.start_as(&ada, 7));
    // The contract, the product and its first stop.
    assert_eq!(named.0.len(), 3);

    let (g, ada, bo) = make();
    g.start(&bo);
    g.start(&bo);
    assert_eq!(g.try_hand_over(&bo, 1, &ada), Ok(()));
    assert_eq!(written(&g, |g| g.start_as(&ada, 7)), named);
}

/// The most that the network lets one change answer, in bytes. A reading is only a
/// trial run, but another contract may ask for the same list inside a change.
const MOST_ANSWER_BYTES: usize = 16_384;

fn length(e: &Env, answer: impl IntoVal<Env, Val>) -> usize {
    let answer = xdr::ScVal::try_from_val(e, &answer.into_val(e)).unwrap();
    answer.to_xdr(xdr::Limits::none()).unwrap().len()
}

/// Every text as long as it may be, in the longest trail: once with as many notes as fit, once with as many hand overs.
#[test]
fn the_longest_trail_and_the_fullest_group_fit_in_one_answer() {
    let g = group();
    let long = |bytes: usize| g.text(&"x".repeat(bytes));
    let wallets: List<_> = (0..30).map(|_| Address::generate(&g.e)).collect();
    for wallet in &wallets {
        g.trail.allow(wallet, &long(40), &long(40));
    }
    for (number, with_notes) in [(1_u32, true), (2, false)] {
        let mut holder = 0;
        let (name, place, note) = (long(60), long(40), long(120));
        let by = &wallets[holder];
        g.trail
            .start_product(by, &number, &name, &Kind::Grown, &place, &note);
        for at in 2..=28 {
            if with_notes && at < 28 {
                let by = &wallets[holder];
                g.trail.add_stop(by, &number, &Kind::Stored, &place, &note);
            } else {
                g.trail
                    .hand_over(&wallets[holder], &number, &wallets[holder + 1]);
                holder += 1;
            }
        }
        g.trail.stop_allowing(&wallets[holder]);
        g.trail.rescue(&number, &wallets[29]);
        g.trail
            .add_stop(&wallets[29], &number, &Kind::Sold, &place, &note);
        g.trail.allow(&wallets[holder], &long(40), &long(40));
        let stops = g.trail.stops(&number);
        assert_eq!(stops.len(), 30);
        let bytes = length(&g.e, stops);
        assert!(bytes <= MOST_ANSWER_BYTES, "{bytes} bytes");
    }
    let makers = g.trail.makers();
    assert_eq!(makers.len(), 30);
    assert!(length(&g.e, makers) <= MOST_ANSWER_BYTES);
}

/// A stop is a record of its own, so the last one costs what the second did.
#[test]
fn a_long_trail_makes_no_stop_dearer() {
    let g = group();
    let ada = g.maker("Ada");
    g.start(&ada);
    let cost = || {
        assert_eq!(g.try_stop(&ada, 1, Kind::Sent), Ok(()));
        let used = g.e.cost_estimate().resources();
        let read = used.disk_read_entries + used.memory_read_entries;
        (used.write_entries, used.write_bytes, read)
    };
    let second = cost();
    // The product, its new stop, and the mark that this signature was used.
    assert_eq!(second.0, 3);
    g.fill(&ada, 1, 26);
    assert_eq!(cost(), second);
    assert_eq!(g.at(1).stop_count, 27);
}

#[test]
fn each_change_is_told_to_those_who_follow_the_contract() {
    let g = group();
    let (ada, bo) = (Address::generate(&g.e), g.maker("Bo"));
    let here = &g.trail.address;
    let told = |event: xdr::ContractEvent| {
        let all = g.e.events().all().filter_by_contract(here);
        assert_eq!(all.events().last(), Some(&event));
    };
    g.allow(&ada, "Ada");
    // The role's own event, then the maker's name.
    let all = g.e.events().all().filter_by_contract(here);
    assert_eq!(all.events().len(), 2);
    let named = MakerNamed {
        wallet: ada.clone(),
        name: g.text("Ada"),
        place: g.text("Ada's place"),
    };
    told(named.to_xdr(&g.e, here));
    let stop = |by: &Address, stop: u32, kind: Kind, holder: &Address| {
        let written = StopWritten {
            product: 1,
            by: by.clone(),
            stop,
            kind,
            holder: holder.clone(),
        };
        written.to_xdr(&g.e, here)
    };
    g.start(&ada);
    told(stop(&ada, 1, Kind::Grown, &ada));
    g.trail.hand_over(&ada, &1, &bo);
    told(stop(&ada, 2, Kind::HandedOver, &bo));
    g.trail.stop_allowing(&bo);
    assert_eq!(
        g.e.events().all().filter_by_contract(here).events().len(),
        1
    );
    g.trail.rescue(&1, &ada);
    told(stop(&g.owner, 3, Kind::Rescued, &ada));
    assert_eq!(g.try_stop(&ada, 1, Kind::Sold), Ok(()));
    told(stop(&ada, 4, Kind::Sold, &ada));
}

// ---- The value it is published with, and its life ----

#[test]
fn the_group_name_is_checked_when_it_is_published() {
    let publish = |name: Words| {
        let answer = std::panic::catch_unwind(|| {
            let e = new_env();
            let (owner, name) = (Address::generate(&e), String::from_str(&e, &name));
            let values = OriginTrailArgs::__constructor(&owner, &name);
            e.register(OriginTrail, values);
        });
        answer.map_err(|words| words.downcast_ref::<Words>().unwrap().clone())
    };
    for right in ["G".into(), "x".repeat(40)] {
        assert_eq!(publish(right), Ok(()));
    }
    for wrong in [Words::new(), "x".repeat(41)] {
        assert!(publish(wrong)
            .unwrap_err()
            .contains("Error(Contract, #900)"));
    }
}

#[test]
fn no_call_pays_for_weeks_of_the_contracts_life() {
    let g = group();
    let (ada, bo) = (g.maker("Ada"), g.maker("Bo"));
    let life = || g.e.deployer().get_contract_instance_ttl(&g.trail.address);
    // The publish gave it two weeks, and the calls right after it added no life.
    assert_eq!(life(), PUBLISH_KEEP);
    let calls: [&dyn Fn(); 6] = [
        &|| g.allow(&ada, "Ada"),
        &|| {
            g.start(&ada);
        },
        &|| assert_eq!(g.try_stop(&ada, 1, Kind::Sent), Ok(())),
        &|| assert_eq!(g.try_hand_over(&ada, 1, &bo), Ok(())),
        &|| g.trail.stop_allowing(&bo),
        &|| assert_eq!(g.try_rescue(1, &ada), Ok(())),
    ];
    let mut ends = LEDGER + PUBLISH_KEEP;
    for call in calls {
        // A ledger more than six days left: still nothing added.
        g.e.ledger()
            .set_sequence_number(ends - CONTRACT_TOP_UP_BELOW - 1);
        g.allow(&ada, "Ada");
        assert_eq!(life(), CONTRACT_TOP_UP_BELOW + 1);
        // Six days left: back to seven, and no more.
        g.e.ledger()
            .set_sequence_number(ends - CONTRACT_TOP_UP_BELOW);
        call();
        assert_eq!(life(), CONTRACT_KEEP);
        ends = ends - CONTRACT_TOP_UP_BELOW + CONTRACT_KEEP;
    }
}

#[test]
fn a_record_lives_thirty_days_from_its_last_use() {
    let g = group();
    let ada = g.maker("Ada");
    g.start(&ada);
    let life = |key: DataKey| {
        g.e.as_contract(&g.trail.address, || {
            g.e.storage().persistent().get_ttl(&key)
        })
    };
    let lives = || {
        let maker = life(DataKey::TrailMaker(ada.clone()));
        let product = life(DataKey::TrailProduct(1));
        (maker, product, life(DataKey::TrailStop(1, 1)))
    };
    assert_eq!(lives(), (RECORD_KEEP, RECORD_KEEP, RECORD_KEEP));
    g.e.ledger().set_sequence_number(LEDGER + DAY - 1);
    g.fill(&ada, 1, 2);
    let almost = RECORD_TOP_UP_BELOW + 1;
    assert_eq!(lives(), (almost, almost, almost));
    // An old stop is not paid for again: only the maker's and the product's records are used.
    g.e.ledger().set_sequence_number(LEDGER + DAY);
    g.fill(&ada, 1, 3);
    assert_eq!(lives(), (RECORD_KEEP, RECORD_KEEP, RECORD_TOP_UP_BELOW));
    assert_eq!(life(DataKey::TrailStop(1, 3)), RECORD_KEEP);
}
