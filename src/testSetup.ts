// JSDOM does not implement the native dialog API; browser tests cover modality.
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
}

// JSDOM cannot decode blob URLs. Playwright exercises the real image decoder.
if (typeof HTMLImageElement !== 'undefined') {
  HTMLImageElement.prototype.decode = async () => {};
}
