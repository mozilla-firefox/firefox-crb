gczeal(0);
gcparam("perZoneGCEnabled", 1);

const N = 30000;

let z2 = newGlobal({ newCompartment: true });

z2.evaluate(`
    var holder = [];

    function mk() {
        let s = Symbol();
        holder.push(s);
        return s;
    }

    function seal() {
        grayRoot().push(holder);
        holder = null;
    }

    function clear() {
        grayRoot().length = 0;
    }
`);

let ws = new WeakSet();

for (let i = 0; i < N; i++) {
    ws.add(z2.mk());
}

z2.seal();

gc();
gc();

schedulezone(this);
schedulezone("atoms");
gc("zone");

z2.clear();

schedulezone(z2);
schedulezone("atoms");
gc("zone");

let o = {};

for (let i = 0; i < N; i++) {
    o['XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' + i] = i;
}

schedulezone(this);
schedulezone("atoms");
gc("zone");
