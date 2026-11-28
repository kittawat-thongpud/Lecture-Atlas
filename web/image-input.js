(() => {
  'use strict';
  const photoLongEdge = 1200;

  class ImageInput {
    constructor(root, insert) {
      this.insert = insert;
      this.picker = root.querySelector('.lui-image-picker');
      this.dialog = root.querySelector('.lui-image-source-dialog');
      this.video = this.dialog.querySelector('video');
      this.message = this.dialog.querySelector('[role="status"]');
      this.shutter = this.dialog.querySelector('[data-action="capture-image"]');
      this.cameraOption = this.dialog.querySelector('[data-action="image-camera"]');
      this.cameraOption.addEventListener('click', () => this.takePhoto());
      this.dialog.querySelector('[data-action="image-device"]').addEventListener('click', () => this.browse());
      this.probe = 0;
      this.nativeCamera = location.hostname === 'appassets.androidplatform.net'
        && new URLSearchParams(location.search).get('cameraHardware') === 'true';

      this.picker.addEventListener('change', () => {
        const target = this.fileTarget;
        this.fileTarget = null;
        const file = this.picker.files?.[0];
        if (file && target) insert.file(file, target);
      });
      this.picker.addEventListener('cancel', () => { this.fileTarget = null; });
      this.dialog.addEventListener('close', () => {
        if (!this.dialog.open) { this.target = null; this.stopCamera(); }
      });
      this.dialog.querySelector('[data-action="cancel-image-source"]').addEventListener('click', () => this.dialog.close());
      this.shutter.addEventListener('click', () => this.capture());
      this.video.addEventListener('loadeddata', () => {
        this.shutter.disabled = !this.session?.stream || !this.video.videoWidth;
      });
      navigator.mediaDevices?.addEventListener('devicechange', () => this.refreshCamera());
      window.addEventListener('pagehide', () => this.reset());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && this.session?.stream) this.reset();
      });
    }
    // Enumeration does not ask to use the camera. WebView can hide devices before permission.
    async refreshCamera() {
      if (!this.dialog.open) return;
      const probe = ++this.probe;
      const media = navigator.mediaDevices;
      let available = false;
      if (media?.getUserMedia) {
        try { available = (await media.enumerateDevices()).some(device => device.kind === 'videoinput'); }
        catch { /* The Android host can still report camera hardware. */ }
        available ||= this.nativeCamera;
      }
      if (probe === this.probe) this.cameraOption.hidden = !available;
    }
    open(target) {
      this.stopCamera();
      this.target = target;
      this.message.hidden = true;
      this.cameraOption.hidden = !this.nativeCamera;
      window.lecturePanels.showDialog(this.dialog);
      this.refreshCamera();
    }
    browse() {
      this.fileTarget = this.target;
      this.stopCamera();
      this.picker.value = '';
      this.picker.click();
      this.dialog.close();
    }
    async takePhoto() {
      if (!this.target || this.session) return;
      const session = this.session = { target: this.target };
      this.cameraOption.disabled = true;
      this.message.hidden = false;
      this.message.textContent = 'Starting camera…';
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (this.session !== session || !this.dialog.open) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        session.stream = stream;
        for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
          if (this.session !== session) return;
          this.stopCamera();
          this.message.textContent = 'Camera disconnected.';
          this.message.hidden = false;
          this.refreshCamera();
        }, { once: true });
        this.video.srcObject = stream;
        this.video.hidden = false;
        this.shutter.hidden = false;
        this.message.hidden = true;
      } catch (error) {
        if (this.session !== session || !this.dialog.open) return;
        this.stopCamera();
        this.message.textContent = error.name === 'NotAllowedError'
          ? 'Allow camera access to take a photo.' : 'Camera unavailable. Check that it is connected and available.';
      }
    }
    capture() {
      const {video, session} = this;
      if (!session?.stream || !video.videoWidth || !video.videoHeight) return;
      const raster = document.createElement('canvas');
      const fit = Math.min(1, photoLongEdge / Math.max(video.videoWidth, video.videoHeight));
      raster.width = Math.max(1, Math.round(video.videoWidth * fit));
      raster.height = Math.max(1, Math.round(video.videoHeight * fit));
      raster.getContext('2d').drawImage(video, 0, 0, raster.width, raster.height);
      this.insert.photo(raster, session.target);
      this.reset();
    }
    stopCamera() {
      for (const track of this.session?.stream?.getTracks() || []) track.stop();
      this.session = null;
      this.video.srcObject = null;
      this.video.hidden = true;
      this.shutter.disabled = true;
      this.shutter.hidden = true;
      this.cameraOption.disabled = false;
    }
    reset() {
      this.fileTarget = null;
      if (this.dialog.open) this.dialog.close();
      this.stopCamera();
    }
  }
  window.LectureImageInput = ImageInput;
})();
