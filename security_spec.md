# Security Specification & Payload Invariants

## Data Invariants
1. A `UserPreference` document at `/user_preferences/{userId}` can only be read, created, updated, or deleted by the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`), or read/managed by a verified admin.
2. Document IDs must match `^[a-zA-Z0-9_\-]+$` with length <= 128.
3. Timestamps (`createdAt` on create, `updatedAt` on create/update) must equal `request.time`.
4. `/admins/{adminId}` is strictly immutable from client SDKs (`allow write: if false`).
5. A `ResellerPanelSync` document at `/reseller_panels/{resellerId}` is strictly owned by `adminUid == request.auth.uid` for any verified Google-authenticated user (`isSignedIn()`).
6. A `Revendedor` document at `/revendedores/{uid}` can be created, updated, deleted, or listed by its verified owner (`adminUid == request.auth.uid`) or verified admin (`isAdmin()`). An active reseller may read their own document and only decrement `creditos` or increment `demosHoy`; `activo`, `esAdmin`, `uid`, `adminUid`, `correo`, and `resellerSlug` remain immutable.
7. A `ClienteIptv` document at `/clientes/{clienteId}` can only be accessed or mutated by its owner (`ownerUid == request.auth.uid`) or verified administrator (`isAdmin()`).
8. A `Paquete` document at `/paquetes/{paqueteId}` can be created, updated, and deleted by its verified active reseller or admin owner (`ownerUid == request.auth.uid`), and read/listed by signed-in users exclusively when `activo == true` (no PII stored).
9. An `AppUser` document at `/users/{userId}` restricts PII (`email`, `recoveryEmail`) strictly to owner (`isOwner(userId)`), verified admin (`isAdmin()`), or active creator reseller (`createdByResellerId == request.auth.uid`). Self-registration forbids setting `role != 'user'`, `serviceEnabled != false`, `adultEnabled != false`, `superPremiumEnabled != false`, or `resellerCredits != 0`.
10. `/iptv_devices/{deviceId}`, `/support_tickets/{ticketId}`, `/reseller_orders/{orderId}`, `/reseller_ledger/{ledgerId}`, `/custom_channels/{channelId}`, `/canales/{canalId}`, and `/plugins_config/{pluginId}` enforce ownership, bounded arrays/strings, immutable IDs/owners, and `isAdmin()` overrides. `/canales/{canalId}` and `/custom_channels/{channelId}` allow listing only active/URL-bearing catalog items without PII.
11. `/m3u_tokens/{tokenId}` stores only non-PII playlist verification credentials (`token`, `usuario`, `paquete`, `activo`, `venceEn`, `ownerUid`), permitting `get` exclusively by exact matching secret `tokenId` and restricting `list` and mutations to `ownerUid` or `isAdmin()`.
12. Unlisted collections are denied by default (`match /{document=**} { allow read, write: if false; }`).

## Adversarial Payload Checks ("Dirty Dozen")
1. Unauthenticated read/write to any protected collection -> `PERMISSION_DENIED`.
2. Non-owner authenticated user reading or modifying another user's `/users/{userId}`, `/iptv_devices/{deviceId}`, `/support_tickets/{ticketId}`, or `/clientes/{clienteId}` -> `PERMISSION_DENIED`.
3. User attempting self-privilege escalation (`role: 'admin'`, `serviceEnabled: true`, `resellerCredits: 999`) -> `PERMISSION_DENIED`.
4. Suspended reseller (`activo: false`) attempting to create/update clients or orders -> `PERMISSION_DENIED`.
5. Active reseller attempting to increase own `creditos` or change `esAdmin: true` in `/revendedores/{uid}` -> `PERMISSION_DENIED`.
6. Shadow field injection (`ghostField: true`) in any collection -> `PERMISSION_DENIED`.
7. Owner spoofing (`uid != request.auth.uid`, `ownerUid != request.auth.uid`, `userId != request.auth.uid`) -> `PERMISSION_DENIED`.
8. Unverified email spoofing (`email_verified == false` claiming `viejoramironino@gmail.com`) -> `PERMISSION_DENIED`.
9. Oversized arrays (`assignedChannelIds.size() > 500`, `favoriteChannelIds.size() > 200`) or invalid types -> `PERMISSION_DENIED`.
10. Client timestamp spoofing (`updatedAt != request.time` or `createdAt` modified on update) -> `PERMISSION_DENIED`.
11. Oversized document ID (> 128 chars) or ID mismatch (`data.id != docId`) -> `PERMISSION_DENIED`.
12. Blanket `list` query without `resource.data` ownership/admin constraint -> `PERMISSION_DENIED`.
