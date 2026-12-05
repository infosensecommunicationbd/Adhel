"use client";

/* Everything the account page reads or writes about the signed-in shopper:
   their own customers row, their saved addresses, and their portrait. Staff
   equivalents live in ./admin — this module never touches another customer,
   because every read is filtered by the caller's own customer id and every
   write goes through an owner-scoped RPC or an owner-scoped RLS policy. */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  CUSTOMER_IMAGE_BUCKET,
  customerImageSignedUrl,
  isLegacyCustomerImageUrl,
  uploadCustomerImage,
} from "./storage";

type Client = SupabaseClient<Database>;

export type CustomerAddress =
  Database["public"]["Tables"]["customer_addresses"]["Row"];

export type CustomerProfile = {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  /* The stored object path, kept so removal can delete the object it replaced.
     Signed URLs expire, so they are never what we persist. */
  photoPath: string | null;
  photoUrl: string | null;
};

export type AddressInput = {
  label: string;
  recipientName: string;
  phone: string;
  addressLine1: string;
  addressLine2: string;
  area: string;
  city: string;
  postalCode: string;
  deliveryNotes: string;
  isDefault: boolean;
};

function requireOk(error: { message: string } | null, label: string): void {
  if (error) throw new Error(`${label}: ${error.message}`);
}

/* A portrait is either a legacy public URL from before the private bucket, or
   an object under the customer's own folder. Anything else is drift and is
   shown as no photo rather than as a broken image. */
async function resolvePhotoUrl(
  client: Client,
  customerId: string,
  storedPath: string | null,
): Promise<string | null> {
  const path = storedPath?.trim();
  if (!path) return null;
  if (isLegacyCustomerImageUrl(path)) return path;
  if (!path.startsWith(`${customerId}/`)) return null;
  try {
    return await customerImageSignedUrl(client, path);
  } catch {
    /* A missing object should hide the avatar, not fail the whole page. */
    return null;
  }
}

async function readCustomerRow(client: Client, userId: string) {
  const { data, error } = await client
    .from("customers")
    .select("id,full_name,phone,email,photo_url")
    .eq("user_id", userId)
    .maybeSingle();
  requireOk(error, "Load profile");
  return data;
}

export async function loadMyProfile(
  client: Client,
  userId: string,
): Promise<CustomerProfile | null> {
  let data = await readCustomerRow(client, userId);
  if (!data) {
    /* An account created before the signup trigger, or one the shop first met
       at the counter, has no linked customer row yet. Create or adopt it here
       so there is something for an address and a portrait to belong to. */
    const { error } = await client.rpc("ensure_my_customer");
    requireOk(error, "Prepare your account");
    data = await readCustomerRow(client, userId);
  }
  if (!data) return null;

  const photoPath = data.photo_url?.trim() || null;
  return {
    id: data.id,
    fullName: data.full_name ?? "",
    phone: data.phone ?? "",
    email: data.email,
    photoPath,
    photoUrl: await resolvePhotoUrl(client, data.id, photoPath),
  };
}

export async function saveMyProfile(
  client: Client,
  input: { fullName: string; phone: string },
): Promise<void> {
  const { error } = await client.rpc("update_my_customer", {
    new_full_name: input.fullName,
    new_phone: input.phone,
  });
  requireOk(error, "Save profile");
}

/* Upload first, then point the customers row at the new object, then drop the
   old one. Failing between steps leaves an orphaned object rather than a
   customer whose row references an image that is not there. */
export async function saveMyPhoto(
  client: Client,
  profile: CustomerProfile,
  file: File,
): Promise<{ path: string; signedUrl: string }> {
  const uploaded = await uploadCustomerImage(client, profile.id, file);
  const { error } = await client.rpc("set_my_customer_photo", {
    new_photo_path: uploaded.path,
  });
  requireOk(error, "Save photo");
  await deleteStoredPhoto(client, profile);
  return uploaded;
}

export async function removeMyPhoto(
  client: Client,
  profile: CustomerProfile,
): Promise<void> {
  const { error } = await client.rpc("set_my_customer_photo", {
    new_photo_path: null,
  });
  requireOk(error, "Remove photo");
  await deleteStoredPhoto(client, profile);
}

/* Legacy public URLs are references, not objects this session may delete, so
   only owned bucket paths are removed. */
async function deleteStoredPhoto(
  client: Client,
  profile: CustomerProfile,
): Promise<void> {
  const path = profile.photoPath;
  if (!path || isLegacyCustomerImageUrl(path)) return;
  if (!path.startsWith(`${profile.id}/`)) return;
  await client.storage.from(CUSTOMER_IMAGE_BUCKET).remove([path]);
}

export async function loadMyAddresses(
  client: Client,
  customerId: string,
): Promise<CustomerAddress[]> {
  const { data, error } = await client
    .from("customer_addresses")
    .select("*")
    .eq("customer_id", customerId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true });
  requireOk(error, "Load addresses");
  return data ?? [];
}

function addressColumns(customerId: string, input: AddressInput) {
  return {
    customer_id: customerId,
    label: input.label.trim() || "Home",
    recipient_name: input.recipientName.trim(),
    phone: input.phone.trim(),
    address_line_1: input.addressLine1.trim(),
    address_line_2: input.addressLine2.trim() || null,
    area: input.area.trim() || null,
    city: input.city.trim(),
    postal_code: input.postalCode.trim() || null,
    delivery_notes: input.deliveryNotes.trim() || null,
  };
}

/* One partial unique index enforces a single default per customer, so the old
   default is always cleared before the new one is written. Clearing first
   means a failure leaves no default rather than two. */
async function clearOtherDefaults(
  client: Client,
  customerId: string,
  exceptId?: string,
): Promise<void> {
  const query = client
    .from("customer_addresses")
    .update({ is_default: false })
    .eq("customer_id", customerId)
    .eq("is_default", true);
  const { error } = exceptId ? await query.neq("id", exceptId) : await query;
  requireOk(error, "Update default address");
}

export async function createMyAddress(
  client: Client,
  customerId: string,
  input: AddressInput,
  isFirstAddress: boolean,
): Promise<void> {
  /* The first address a shopper saves is their default whether they ticked the
     box or not, otherwise checkout has nothing to preselect. */
  const isDefault = input.isDefault || isFirstAddress;
  if (isDefault) await clearOtherDefaults(client, customerId);
  const { error } = await client
    .from("customer_addresses")
    .insert({ ...addressColumns(customerId, input), is_default: isDefault });
  requireOk(error, "Save address");
}

export async function updateMyAddress(
  client: Client,
  customerId: string,
  addressId: string,
  input: AddressInput,
): Promise<void> {
  if (input.isDefault) await clearOtherDefaults(client, customerId, addressId);
  const { error } = await client
    .from("customer_addresses")
    .update({
      ...addressColumns(customerId, input),
      is_default: input.isDefault,
    })
    .eq("id", addressId)
    .eq("customer_id", customerId);
  requireOk(error, "Save address");
}

export async function makeAddressDefault(
  client: Client,
  customerId: string,
  addressId: string,
): Promise<void> {
  await clearOtherDefaults(client, customerId, addressId);
  const { error } = await client
    .from("customer_addresses")
    .update({ is_default: true })
    .eq("id", addressId)
    .eq("customer_id", customerId);
  requireOk(error, "Set default address");
}

export async function deleteMyAddress(
  client: Client,
  customerId: string,
  addressId: string,
): Promise<void> {
  const { error } = await client
    .from("customer_addresses")
    .delete()
    .eq("id", addressId)
    .eq("customer_id", customerId);
  requireOk(error, "Delete address");
}
