# Opal Assist on the phone: patch for the Opa app

`opal-assist-phone.patch` belongs in the **Opa-Mobile-Companion** repository, which is separate from
this one. It was made against its commit `9375bad` and is applied there only on the local branch `claude/opal-assist-phone` (`56d553b`), not on `main`.

It adds an **Opal Assist** row to the Voice tab, under More. The person types, sees exactly what will
be sent with names hidden, and then sends. It uses the portal's existing `/api/assist` routes and the
app's existing sign-in. It adds no packages and needs no portal change or migration.

**It is online only.** There is no AI on the iPhone. With no connection it says so, keeps the words in
the box and queues nothing. The Mac's offline helper can't serve a phone: it answers only on the Mac's
own `127.0.0.1`.

To apply it, from the app's folder on a new branch:

```bash
git apply --index "<this repository>/docs/mobile/patches/opal-assist-phone.patch"
```

Then run `npx tsc --noEmit` and `npx jest`. Not yet tried in the simulator or on a real iPhone.
