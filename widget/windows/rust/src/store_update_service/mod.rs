/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nserror::{nsresult, NS_OK};
use nsstring::{nsAString, nsString};
use windows::ApplicationModel::Package;
use windows::Services::Store::{StoreContext, StorePackageUpdate};
use windows_collections::IVectorView;
use xpcom::interfaces::{nsIStoreUpdate, nsIStoreUpdateCheckCallback};
use xpcom::{xpcom, xpcom_method, RefPtr};

#[xpcom(implement(nsIStoreUpdate), nonatomic)]
struct StoreUpdate {
    store_product_id: nsString,
}

impl StoreUpdate {
    fn new(store_product_id: nsString) -> RefPtr<nsIStoreUpdate> {
        RefPtr::new(
            StoreUpdate::allocate(InitStoreUpdate { store_product_id }).coerce::<nsIStoreUpdate>(),
        )
    }

    xpcom_method!(get_store_product_id => GetStoreProductId() -> nsAString);
    fn get_store_product_id(&self) -> Result<nsString, nsresult> {
        Ok(self.store_product_id.clone())
    }
}

#[xpcom(implement(nsIStoreUpdateService), nonatomic)]
struct StoreUpdateService {}

impl StoreUpdateService {
    async fn get_store_product_id(context: &StoreContext) -> windows::core::Result<nsString> {
        let result = context.GetStoreProductForCurrentAppAsync()?.await?;
        let store_id = result.Product()?.StoreId()?;
        Ok(nsString::from(&store_id[..]))
    }

    async fn check_for_update_impl() -> windows::core::Result<Option<RefPtr<nsIStoreUpdate>>> {
        let context = StoreContext::GetDefault()?;
        let updates: IVectorView<StorePackageUpdate> =
            context.GetAppAndOptionalStorePackageUpdatesAsync()?.await?;
        // The list also contains updates to optional packages, which aren't
        // updates to Firefox itself.
        let family_name = Package::Current()?.Id()?.FamilyName()?;
        let mut has_app_update = false;
        for i in 0..updates.Size()? {
            if updates.GetAt(i)?.Package()?.Id()?.FamilyName()? == family_name {
                has_app_update = true;
                break;
            }
        }
        if !has_app_update {
            return Ok(None);
        }
        let store_product_id = Self::get_store_product_id(&context)
            .await
            .unwrap_or_else(|_| nsString::new());
        Ok(Some(StoreUpdate::new(store_product_id)))
    }

    xpcom_method!(check_for_update => CheckForUpdate(callback: *const nsIStoreUpdateCheckCallback));
    fn check_for_update(&self, callback: &nsIStoreUpdateCheckCallback) -> Result<(), nsresult> {
        let callback = RefPtr::new(callback);
        moz_task::spawn_local("StoreUpdateService::check_for_update", async move {
            let (update, status) = match Self::check_for_update_impl().await {
                Ok(update) => (update, NS_OK),
                Err(e) => (None, nsresult(e.code().0 as u32)),
            };
            let update_ptr = update
                .as_deref()
                .map_or(std::ptr::null(), |u| u as *const nsIStoreUpdate);
            unsafe { callback.Callback(update_ptr, status) };
        })
        .detach();

        Ok(())
    }
}

#[no_mangle]
pub extern "C" fn new_windows_store_update_service(
    iid: *const xpcom::nsIID,
    result: *mut *mut xpcom::reexports::libc::c_void,
) -> nsresult {
    let service = StoreUpdateService::allocate(InitStoreUpdateService {});
    // SAFETY: The caller is responsible to pass a valid IID and pointer-to-pointer.
    unsafe { service.QueryInterface(iid, result) }
}
