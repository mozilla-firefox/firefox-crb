export {};

declare global {
  type Extension = import("resource://gre/modules/Extension.sys.mjs").Extension;

  type DeferredTask =
    import("moz-src:///toolkit/modules/DeferredTask.sys.mjs").DeferredTask;
}
