//! The trails of a group's products, from the first stop to "sold".
//!
//! A group has one organizer and up to 30 makers. A maker starts a product and
//! holds it. The one who holds it writes its next stop, or hands it over to
//! another maker. Each stop keeps the wallet that signed it, and the maker's
//! name and place as they were at that moment. No call changes or removes a stop.
//!
//! Who may do what, and nothing else:
//!
//! - **The organizer** (OpenZeppelin's admin, the `owner` it is published with):
//!   `allow` gives a wallet the maker role or changes its name and place,
//!   `stop_allowing` takes the role back, and `rescue` names a new holder for a
//!   product whose holder lost the role.
//! - **A maker** (OpenZeppelin's role `maker`): `start_product`. And only for a
//!   product that this maker holds: `add_stop` and `hand_over`.
//! - **Anyone**: every reading.
//!
//! The organizer writes no stop but a rescue, unless the organizer's own wallet
//! is allowed as a maker too, by the same `allow` and under a name that all can
//! see. To forbid that would hide more: an organizer could allow a second wallet.
//! For the same reason the organizer's real power is larger than one call: to stop
//! a maker, rescue the product and allow the maker again moves a product too. The
//! trail always shows it as a rescue.
//!
//! OpenZeppelin's `access_control` can also hand over the admin, let someone give
//! up a role and more. This contract offers none of those calls: the organizer
//! never changes, and only the organizer gives or takes the role.
//!
//! The one who starts a product also picks its number. The network lets a change
//! touch only the records that its trial run named, and the wallet's window can
//! stay open for minutes after that. A number counted here would name another
//! record as soon as somebody else started a product, and the change would fail.
//!
//! The contract knows who wrote a stop and when. It cannot know whether the words
//! are true. It holds no money.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, String, Symbol, Vec,
};
use stellar_access::access_control;
use stellar_macros::{only_admin, only_role};

#[cfg(test)]
mod test;

/// The most makers at one time.
pub const MOST_MAKERS: u32 = 30;
/// The most stops of one product. `last_place` says which stops may take the last three.
pub const MOST_STOPS: u32 = 30;
/// The most products one reading answers.
pub const MOST_LISTED: u32 = 20;
/// The longest texts, in bytes. Only a note may be empty.
pub const MOST_NAME_BYTES: u32 = 40;
pub const MOST_PLACE_BYTES: u32 = 40;
pub const MOST_PRODUCT_BYTES: u32 = 60;
pub const MOST_NOTE_BYTES: u32 = 120;
/// The largest number a product can have: short enough to type from a label.
pub const MOST_NUMBER: u32 = 999_999;

/// The role that lets a wallet write, as `#[only_role(by, "maker")]` names it.
const MAKER: Symbol = symbol_short!("maker");

/// One day of ledgers: one closes about every five seconds.
const DAY: u32 = 17_280;
/// The life the constructor gives the contract, which the publish pays once.
const PUBLISH_KEEP: u32 = 14 * DAY;
/// A call tops the contract up only when this much or less is left...
const CONTRACT_TOP_UP_BELOW: u32 = 6 * DAY;
/// ...and then to this, so no call pays for more than a week of its life.
const CONTRACT_KEEP: u32 = 7 * DAY;
/// The same for a record a call uses: at 29 days left or less, back to 30.
const RECORD_TOP_UP_BELOW: u32 = 29 * DAY;
const RECORD_KEEP: u32 = 30 * DAY;

/// Every refusal of this contract's own, numbered from 900. A wallet without the
/// maker role meets OpenZeppelin's own number first: 2000.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The constructor's group name is 1 to `MOST_NAME_BYTES` bytes.
    GroupNameOutOfRange = 900,
    /// A maker's name is 1 to `MOST_NAME_BYTES` bytes.
    MakerNameOutOfRange = 901,
    /// A place is 1 to `MOST_PLACE_BYTES` bytes.
    PlaceOutOfRange = 902,
    /// The group has all its `MOST_MAKERS` makers.
    TooManyMakers = 903,
    /// The wallet named in the call does not have the maker role.
    NotAMaker = 904,
    /// A product's name is 1 to `MOST_PRODUCT_BYTES` bytes.
    ProductNameOutOfRange = 905,
    /// A note is at most `MOST_NOTE_BYTES` bytes.
    NoteTooLong = 906,
    /// Only `hand_over` and `rescue` write their own kinds, and no trail starts with "sold".
    KindNotAllowed = 907,
    /// No product has this number.
    NoSuchProduct = 908,
    /// Another wallet holds this product.
    NotYourProduct = 909,
    /// The product was sold: its trail takes no more stops.
    TrailClosed = 910,
    /// The places that are left are kept for later kinds of stop.
    NoRoomLeft = 911,
    /// This wallet already holds the product.
    AlreadyYours = 912,
    /// The holder still has the maker role, so there is nothing to rescue.
    HolderStillAllowed = 913,
    /// A product's number is 1 to `MOST_NUMBER`.
    NumberOutOfRange = 914,
    /// Another product has this number.
    NumberTaken = 915,
}

/// What happened at a stop.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Kind {
    Grown = 0,
    Made = 1,
    Packed = 2,
    Stored = 3,
    Sent = 4,
    /// Closes the trail.
    Sold = 5,
    /// Written by `hand_over`: the product has a new holder.
    HandedOver = 6,
    /// Written by `rescue`: the organizer named the new holder.
    Rescued = 7,
}

/// A wallet with the name and place that the organizer gave it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Maker {
    pub wallet: Address,
    pub name: String,
    pub place: String,
}

/// One stop of a trail, written once.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stop {
    pub kind: Kind,
    /// Who signed it, as the group knew them at that moment. A rescue has the
    /// organizer's wallet, the group's name and no place.
    pub by: Maker,
    /// The new holder, for a hand over or a rescue; empty for every other kind.
    /// A list of one, because the SDK's tests cannot hold an `Option` of a contract's own type.
    pub to: Vec<Maker>,
    /// Where it happened. Empty for a hand over and a rescue: `by` and `to` have places.
    pub place: String,
    /// May be empty.
    pub note: String,
    /// When it was written, in seconds since 1970.
    pub time: u64,
}

/// One product. Its stops are records of their own.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Product {
    /// Picked by the one who started it. No two products have the same.
    pub number: u32,
    /// The number of the product that was started before this one; 0 for the first.
    pub before: u32,
    pub name: String,
    /// The only wallet that may write the next stop, while it has the maker role.
    pub holder: Address,
    pub stop_count: u32,
    /// Whether the product was sold.
    pub closed: bool,
}

/// The group, as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Overview {
    pub organizer: Address,
    pub group_name: String,
    pub maker_count: u32,
    pub product_count: u32,
    /// The number of the product that was started last; 0 while there is none.
    pub newest: u32,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    TrailGroupName,
    /// How many products there are.
    TrailProducts,
    /// The number of the product that was started last. Each product names the one before it.
    TrailNewest,
    /// A maker's name and place. The role alone says whether the wallet may write.
    TrailMaker(Address),
    TrailProduct(u32),
    /// One stop, by the product's number and the stop's place in the trail, from 1.
    /// So a stop costs the same in a long trail as in a short one.
    TrailStop(u32, u32),
}

/// The organizer allowed a maker, or gave one another name or place.
/// OpenZeppelin tells when the role itself is given and taken (`role_granted`, `role_revoked`).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MakerNamed {
    #[topic]
    pub wallet: Address,
    pub name: String,
    pub place: String,
}

/// A trail got its next stop. The first stop of a product is number 1.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StopWritten {
    #[topic]
    pub product: u32,
    #[topic]
    pub by: Address,
    pub stop: u32,
    pub kind: Kind,
    /// Who holds the product now.
    pub holder: Address,
}

#[contract]
pub struct OriginTrail;

#[contractimpl]
impl OriginTrail {
    /// Runs once, when the contract is published: checks and stores its values, and keeps it alive two weeks.
    pub fn __constructor(e: &Env, owner: Address, group_name: String) {
        if !fits(&group_name, 1, MOST_NAME_BYTES) {
            panic_with_error!(e, Error::GroupNameOutOfRange);
        }
        access_control::set_admin(e, &owner);
        let instance = e.storage().instance();
        instance.set(&DataKey::TrailGroupName, &group_name);
        instance.set(&DataKey::TrailProducts, &0_u32);
        instance.set(&DataKey::TrailNewest, &0_u32);
        instance.extend_ttl(PUBLISH_KEEP, PUBLISH_KEEP);
    }

    /// The organizer only: lets a wallet write under this name and place. For a wallet that is allowed already, changes them; old stops keep the old ones.
    #[only_admin]
    pub fn allow(e: &Env, wallet: Address, name: String, place: String) -> Result<(), Error> {
        if !fits(&name, 1, MOST_NAME_BYTES) {
            return Err(Error::MakerNameOutOfRange);
        }
        if !fits(&place, 1, MOST_PLACE_BYTES) {
            return Err(Error::PlaceOutOfRange);
        }
        if maker_of(e, &wallet).is_none() {
            if access_control::get_role_member_count(e, &MAKER) == MOST_MAKERS {
                return Err(Error::TooManyMakers);
            }
            access_control::grant_role_no_auth(e, &wallet, &MAKER, &organizer(e));
        }
        let maker = Maker {
            wallet: wallet.clone(),
            name: name.clone(),
            place: place.clone(),
        };
        let key = DataKey::TrailMaker(wallet.clone());
        e.storage().persistent().set(&key, &maker);
        keep_record_alive(e, &key);
        MakerNamed {
            wallet,
            name,
            place,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(())
    }

    /// The organizer only: takes the maker role from a wallet. Its stops stay, and it still holds its products until each one is rescued.
    #[only_admin]
    pub fn stop_allowing(e: &Env, wallet: Address) -> Result<(), Error> {
        maker_of(e, &wallet).ok_or(Error::NotAMaker)?;
        access_control::revoke_role_no_auth(e, &wallet, &MAKER, &organizer(e));
        e.storage()
            .persistent()
            .remove(&DataKey::TrailMaker(wallet));
        keep_contract_alive(e);
        Ok(())
    }

    /// A maker only, signing this call: starts a product under a number that no product has yet, with its first stop, and holds it.
    #[only_role(by, "maker")]
    pub fn start_product(
        e: &Env,
        by: Address,
        number: u32,
        name: String,
        kind: Kind,
        place: String,
        note: String,
    ) -> Result<(), Error> {
        if !(1..=MOST_NUMBER).contains(&number) {
            return Err(Error::NumberOutOfRange);
        }
        if product_of(e, number).is_some() {
            return Err(Error::NumberTaken);
        }
        if !fits(&name, 1, MOST_PRODUCT_BYTES) {
            return Err(Error::ProductNameOutOfRange);
        }
        if kind == Kind::Sold {
            return Err(Error::KindNotAllowed);
        }
        let product = Product {
            number,
            before: newest(e),
            name,
            holder: by.clone(),
            stop_count: 0,
            closed: false,
        };
        let instance = e.storage().instance();
        instance.set(&DataKey::TrailProducts, &(product_count(e) + 1));
        instance.set(&DataKey::TrailNewest, &number);
        write_own_stop(e, product, &by, kind, place, note)
    }

    /// The maker who holds the product only, signing this call: writes its next stop. "Sold" closes the trail.
    #[only_role(by, "maker")]
    pub fn add_stop(
        e: &Env,
        by: Address,
        product: u32,
        kind: Kind,
        place: String,
        note: String,
    ) -> Result<(), Error> {
        let product = open_product_held_by(e, product, &by)?;
        write_own_stop(e, product, &by, kind, place, note)
    }

    /// The maker who holds the product only, signing this call: hands it over to another maker, who alone can write its next stop.
    #[only_role(by, "maker")]
    pub fn hand_over(e: &Env, by: Address, product: u32, to: Address) -> Result<(), Error> {
        let product = open_product_held_by(e, product, &by)?;
        if to == by {
            return Err(Error::AlreadyYours);
        }
        let to = maker_of(e, &to).ok_or(Error::NotAMaker)?;
        let by = maker_of(e, &by).unwrap();
        write_new_holder(e, product, Kind::HandedOver, by, to)
    }

    /// The organizer only: names a new holder for an open product whose holder is not allowed any more. The trail shows it as a rescue.
    #[only_admin]
    pub fn rescue(e: &Env, product: u32, to: Address) -> Result<(), Error> {
        let product = open_product(e, product)?;
        if maker_of(e, &product.holder).is_some() {
            return Err(Error::HolderStillAllowed);
        }
        let to = maker_of(e, &to).ok_or(Error::NotAMaker)?;
        let by = Maker {
            wallet: organizer(e),
            name: group_name(e),
            place: String::from_str(e, ""),
        };
        write_new_holder(e, product, Kind::Rescued, by, to)
    }

    /// Anyone: the group's organizer and name, and how many makers and products it has.
    pub fn overview(e: &Env) -> Overview {
        Overview {
            organizer: organizer(e),
            group_name: group_name(e),
            maker_count: access_control::get_role_member_count(e, &MAKER),
            product_count: product_count(e),
            newest: newest(e),
        }
    }

    /// Anyone: every wallet that is allowed now, with its name and place, in no fixed order.
    // Reads three records for each maker, and a change that read them all would pay rent for all: a page asks for it, no change here does.
    pub fn makers(e: &Env) -> Vec<Maker> {
        let mut listed = Vec::new(e);
        for at in 0..access_control::get_role_member_count(e, &MAKER) {
            let wallet = access_control::get_role_member(e, &MAKER, at);
            listed.push_back(maker_of(e, &wallet).unwrap());
        }
        listed
    }

    /// Anyone: one product, or nothing when no product has this number.
    pub fn product(e: &Env, number: u32) -> Option<Product> {
        product_of(e, number)
    }

    /// Anyone: every stop of a product, from the first. At most `MOST_STOPS`; none when no product has this number.
    pub fn stops(e: &Env, number: u32) -> Vec<Stop> {
        let mut listed = Vec::new(e);
        let count = product_of(e, number).map_or(0, |product| product.stop_count);
        for place in 1..=count {
            let key = DataKey::TrailStop(number, place);
            listed.push_back(e.storage().persistent().get(&key).unwrap());
        }
        listed
    }

    /// Anyone: the products that were started before product `before`, newest first; 0 starts from the newest. At most `most`, and never more than `MOST_LISTED`.
    pub fn products(e: &Env, before: u32, most: u32) -> Vec<Product> {
        let mut number = if before == 0 {
            newest(e)
        } else {
            product_of(e, before).map_or(0, |product| product.before)
        };
        let mut listed = Vec::new(e);
        while number != 0 && listed.len() < most.min(MOST_LISTED) {
            let product = product_of(e, number).unwrap();
            number = product.before;
            listed.push_back(product);
        }
        listed
    }
}

/// The last place in a trail that a stop of this kind may take.
///
/// The last three places are kept, one for each step that must still be possible
/// in a long trail: a hand over, then a rescue, then "sold". So a holder with the
/// maker role can always close the trail, and no trail is ever full and open.
fn last_place(kind: Kind) -> u32 {
    match kind {
        Kind::Sold => MOST_STOPS,
        Kind::Rescued => MOST_STOPS - 1,
        Kind::HandedOver => MOST_STOPS - 2,
        _ => MOST_STOPS - 3,
    }
}

/// A stop that a maker describes: checks its kind and its words.
fn write_own_stop(
    e: &Env,
    product: Product,
    by: &Address,
    kind: Kind,
    place: String,
    note: String,
) -> Result<(), Error> {
    if matches!(kind, Kind::HandedOver | Kind::Rescued) {
        return Err(Error::KindNotAllowed);
    }
    if !fits(&place, 1, MOST_PLACE_BYTES) {
        return Err(Error::PlaceOutOfRange);
    }
    if !fits(&note, 0, MOST_NOTE_BYTES) {
        return Err(Error::NoteTooLong);
    }
    let stop = Stop {
        kind,
        by: maker_of(e, by).unwrap(),
        to: Vec::new(e),
        place,
        note,
        time: e.ledger().timestamp(),
    };
    write_stop(e, product, stop)
}

/// The only way a product gets another holder.
fn write_new_holder(
    e: &Env,
    mut product: Product,
    kind: Kind,
    by: Maker,
    to: Maker,
) -> Result<(), Error> {
    product.holder = to.wallet.clone();
    let stop = Stop {
        kind,
        by,
        to: Vec::from_array(e, [to]),
        place: String::from_str(e, ""),
        note: String::from_str(e, ""),
        time: e.ledger().timestamp(),
    };
    write_stop(e, product, stop)
}

/// Writes the next stop as a record of its own. Nothing else in this contract writes one.
fn write_stop(e: &Env, mut product: Product, stop: Stop) -> Result<(), Error> {
    if product.stop_count >= last_place(stop.kind) {
        return Err(Error::NoRoomLeft);
    }
    product.stop_count += 1;
    product.closed = stop.kind == Kind::Sold;

    let key = DataKey::TrailProduct(product.number);
    e.storage().persistent().set(&key, &product);
    keep_record_alive(e, &key);
    let key = DataKey::TrailStop(product.number, product.stop_count);
    e.storage().persistent().set(&key, &stop);
    keep_record_alive(e, &key);

    StopWritten {
        product: product.number,
        by: stop.by.wallet,
        stop: product.stop_count,
        kind: stop.kind,
        holder: product.holder,
    }
    .publish(e);
    keep_contract_alive(e);
    Ok(())
}

/// The maker's name and place, while the wallet has the role.
fn maker_of(e: &Env, wallet: &Address) -> Option<Maker> {
    access_control::has_role(e, wallet, &MAKER)?;
    let key = DataKey::TrailMaker(wallet.clone());
    let maker = e.storage().persistent().get(&key)?;
    keep_record_alive(e, &key);
    Some(maker)
}

fn open_product(e: &Env, number: u32) -> Result<Product, Error> {
    let product = product_of(e, number).ok_or(Error::NoSuchProduct)?;
    if product.closed {
        return Err(Error::TrailClosed);
    }
    Ok(product)
}

fn open_product_held_by(e: &Env, number: u32, wallet: &Address) -> Result<Product, Error> {
    let product = open_product(e, number)?;
    if product.holder != *wallet {
        return Err(Error::NotYourProduct);
    }
    Ok(product)
}

fn product_of(e: &Env, number: u32) -> Option<Product> {
    e.storage().persistent().get(&DataKey::TrailProduct(number))
}

fn product_count(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::TrailProducts).unwrap()
}

fn newest(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::TrailNewest).unwrap()
}

fn group_name(e: &Env) -> String {
    e.storage()
        .instance()
        .get(&DataKey::TrailGroupName)
        .unwrap()
}

/// Never empty: the constructor sets the admin, and no call here moves or removes it.
fn organizer(e: &Env) -> Address {
    access_control::get_admin(e).unwrap()
}

fn fits(text: &String, least: u32, most: u32) -> bool {
    (least..=most).contains(&text.len())
}

fn keep_record_alive(e: &Env, key: &DataKey) {
    e.storage()
        .persistent()
        .extend_ttl(key, RECORD_TOP_UP_BELOW, RECORD_KEEP);
}

fn keep_contract_alive(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(CONTRACT_TOP_UP_BELOW, CONTRACT_KEEP);
}
