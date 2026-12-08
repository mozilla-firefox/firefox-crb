/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { XPCOMUtils } from "resource://gre/modules/XPCOMUtils.sys.mjs";

/**
 * @import { ModelHub } from "./content/ModelHub.sys.mjs"
 * @import { ProgressAndStatusCallbackParams } from "./content/Utils.sys.mjs"
 * @import { ModelFileHeaders } from "./ml.d.ts"
 */

/**
 * @typedef {{ onProgress: (progress: number, currentLoaded: number, totalLoaded: number, total: number) => void }} MLModelDownloadProgressCallback
 */

/**
 * @typedef {object} DownloadInfo
 * @property {string} sessionId
 * @property {string} engineId
 * @property {string} taskName
 * @property {string} model
 * @property {string} revision
 * @property {string[]} files
 * @property {string} progressToken
 * @property {AbortController} abortController
 * @property {MLModelDownloadProgressCallback | null} progressCallback
 * @property {nsIMLModelDownloadCompletionCallback} completionCallback
 * @property {Map<string, { localPath: string, headers: ModelFileHeaders }>} downloadedFiles
 * @property {number} totalFiles
 * @property {number} completedFiles
 */

const lazy = XPCOMUtils.declareLazy({
  ModelHub: "chrome://global/content/ml/ModelHub.sys.mjs",
  MLEngineParent:
    "moz-src:///toolkit/components/ml/actors/MLEngineParent.sys.mjs",
  console: () => {
    return console.createInstance({
      maxLogLevelPref: "browser.ml.logLevel",
      logModule: "MLModelHubService",
    });
  },
});

/**
 * Thin XPCOM layer around ModelHub.sys.mjs, to be able to interact with it from
 * native code.
 */
export class MLModelHubService {
  /** @type {ModelHub | null} */
  #modelHub = null;

  /** @type {Map<string, DownloadInfo>} */
  #activeDownloads = new Map();

  classID = Components.ID("{e381b167-cb68-429c-9d57-35acf9054505}");
  QueryInterface = ChromeUtils.generateQI([Ci.nsIMLModelHub]);

  /**
   * @returns {Promise<ModelHub>}
   */
  async #getModelHub() {
    if (!this.#modelHub) {
      const MODEL_HUB_ROOT_URL = Services.prefs.getStringPref(
        "browser.ml.modelHubRootUrl"
      );
      const MODEL_HUB_URL_TEMPLATE = Services.prefs.getStringPref(
        "browser.ml.modelHubUrlTemplate"
      );
      this.#modelHub = new lazy.ModelHub({
        rootUrl: MODEL_HUB_ROOT_URL,
        urlTemplate: MODEL_HUB_URL_TEMPLATE,
        allowDenyList: await lazy.MLEngineParent.getAllowDenyList(),
      });
    }

    return this.#modelHub;
  }

  /**
   * @param {string} engineId
   * @param {string} model
   * @param {string} revision
   * @param {string} filenae
   * @returns {Promise<boolean>}
   */
  async isModelAvailable(engineId, model, revision, filenae) {
    if (!engineId || !model || !revision || !filenae) {
      lazy.console.error(
        `isModelAvailable, invalid arguments: {engineId: ${engineId}, ` +
          `model: ${model}, revision: ${revision}, filename: ${filenae}}`
      );
      return false;
    }

    try {
      const modelHub = await this.#getModelHub();

      lazy.console.debug(
        `[XPCOM] Checking actual availability for ${engineId}:${model}/${revision}/${filenae}`
      );

      const isAvailable = await modelHub.isModelAvailable(model, revision, {
        file: filenae,
      });

      lazy.console.debug(
        `[XPCOM] Model ${engineId}:${model}@${revision} availability: ${isAvailable}`
      );

      return isAvailable;
    } catch (error) {
      lazy.console.error(
        `[XPCOM] ERROR: Exception checking model availability for ${engineId}:${model}@${revision}: ${error}`
      );
      return false;
    }
  }

  /**
   * @param {string} aEngineId
   * @param {string} aModel
   * @param {string} aRevision
   * @param {string} aFilename
   * @returns {Promise<boolean>}
   */
  async isModelInstalled(aEngineId, aModel, aRevision, aFilename) {
    if (!aEngineId || !aModel || !aRevision || !aFilename) {
      lazy.console.error(
        `isModelInstalled, invalid arguments: {aEngineId: ${aEngineId},
         aModel: ${aModel}, aRevision: ${aRevision}, aFilename: ${aFilename}}`
      );
      return false;
    }

    try {
      const modelHub = await this.#getModelHub();

      lazy.console.debug(
        `[XPCOM] Checking installed status for ${aEngineId}:${aModel}/${aRevision}/${aFilename}`
      );

      const isInstalled = await modelHub.isModelInstalled(aModel, aRevision, {
        file: aFilename,
      });

      lazy.console.debug(
        `[XPCOM] Model ${aEngineId}:${aModel}@${aRevision} installed: ${isInstalled}`
      );

      return isInstalled;
    } catch (error) {
      lazy.console.error(
        `[XPCOM] ERROR: Exception checking model installed status for ${aEngineId}:${aModel}@${aRevision}: ${error}`
      );
      return false;
    }
  }

  /**
   * @param {string} engineId
   * @param {string} taskName
   * @param {string} model
   * @param {string} revision
   * @param {string[]} files
   * @param {string} progressToken
   * @param {MLModelDownloadProgressCallback | null} progressCallback
   * @param {nsIMLModelDownloadCompletionCallback} completionCallback
   * @returns {string} The session id, or an error message if validation failed.
   */
  downloadModel(
    engineId,
    taskName,
    model,
    revision,
    files,
    progressToken,
    progressCallback,
    completionCallback
  ) {
    lazy.console.debug(
      `MLModelHubService.downloadModel called for ${model}@${revision} with ${
        files ? files.length : 0
      } files`
    );

    if (!taskName || !model || !revision || !files || files.length === 0) {
      const error = "Task name, model, revision, and files must be provided";
      lazy.console.error(`Download argument validation failed: ${error}`);
      if (completionCallback) {
        try {
          completionCallback.onError(error);
        } catch (e) {
          lazy.console.error("Error calling completion callback:", e);
        }
      }
      return error;
    }

    const sessionId = `${Date.now()}-${Math.random()}`;

    /** @type {DownloadInfo} */
    const downloadInfo = {
      sessionId,
      engineId,
      taskName,
      model,
      revision,
      files: Array.from(files),
      progressToken,
      abortController: new AbortController(),
      progressCallback,
      completionCallback,
      downloadedFiles: new Map(),
      totalFiles: files.length,
      completedFiles: 0,
    };

    this.#activeDownloads.set(sessionId, downloadInfo);

    lazy.console.debug(
      `Created download session ${sessionId} for ${model}@${revision}, starting async download`
    );

    this.#startDownload(downloadInfo).catch(async error => {
      lazy.console.error(`Download failed for session ${sessionId}:`, error);
      await this.#recordDownload(downloadInfo);
      this.#completeDownload(sessionId, false, error.message);
    });

    return sessionId;
  }

  /**
   * @param {string} aProgressToken
   */
  cancelDownload(aProgressToken) {
    for (const downloadInfo of this.#activeDownloads.values()) {
      if (downloadInfo.progressToken === aProgressToken) {
        lazy.console.debug(
          `Cancelling download session ${downloadInfo.sessionId}`
        );
        downloadInfo.abortController.abort();
        return;
      }
    }
  }

  /**
   * @param {DownloadInfo} downloadInfo
   */
  async #startDownload(downloadInfo) {
    const modelHub = await this.#getModelHub();
    const {
      sessionId,
      engineId,
      taskName,
      model,
      revision,
      files,
      progressCallback,
      abortController,
    } = downloadInfo;

    lazy.console.debug(
      `Starting download session ${sessionId} for model ${model}@${revision} (${
        files.length
      } files)`
    );

    let currentFileIndex = 0;
    let totalLoaded = 0;

    for (const file of files) {
      try {
        lazy.console.debug(
          `Downloading file ${currentFileIndex + 1}/${
            files.length
          }: ${file} for model ${model}/${revision}`
        );

        let lastLogTime = Date.now();
        let lastLoggedBytes = 0;
        /**
         * @type {((progressData: ProgressAndStatusCallbackParams) => void) | null}
         */
        const progressWrapper = progressCallback
          ? progressData => {
              const {
                progress,
                totalLoaded: fileTotalLoaded,
                total,
              } = progressData;

              if (progressCallback) {
                try {
                  const fileProgress = (currentFileIndex / files.length) * 100;
                  const overallProgress = Math.floor(
                    fileProgress + (progress || 0) / files.length
                  );

                  const now = Date.now();
                  if (now - lastLogTime >= 1000) {
                    const bytesDownloaded =
                      (fileTotalLoaded || 0) - lastLoggedBytes;
                    const timeDiff = (now - lastLogTime) / 1000;
                    const speed = bytesDownloaded / timeDiff;
                    const speedMBps = (speed / (1024 * 1024)).toFixed(2);

                    lazy.console.debug(
                      `Download progress - File: ${file}, Progress: ${(
                        progress || 0
                      ).toFixed(
                        1
                      )}%, Overall: ${overallProgress}%, Loaded: ${fileTotalLoaded}/${total} bytes, Speed: ${speedMBps} MB/s`
                    );

                    lastLogTime = now;
                    lastLoggedBytes = fileTotalLoaded || 0;
                  }

                  progressCallback.onProgress(
                    overallProgress,
                    progressData.currentLoaded || 0,
                    fileTotalLoaded || 0,
                    total || 0
                  );
                } catch (e) {
                  lazy.console.error("Error calling progress callback:", e);
                }
              }
            }
          : null;

        const [localPath, headers] = await modelHub.getModelDataAsFile({
          engineId,
          taskName,
          model,
          revision,
          file,
          progressCallback: progressWrapper,
          abortSignal: abortController.signal,
          featureId: taskName,
          sessionId,
        });

        downloadInfo.downloadedFiles.set(file, { localPath, headers });
        downloadInfo.completedFiles++;
        currentFileIndex++;

        if (headers && headers.fileSize) {
          totalLoaded += headers.fileSize;
        }

        lazy.console.debug(
          `Successfully downloaded file ${file} to ${localPath} (size: ${
            headers?.fileSize || "unknown"
          } bytes)`
        );
      } catch (error) {
        lazy.console.error(`Failed to download file ${file}:`, error);
        throw error;
      }
    }

    lazy.console.debug(
      `Download session ${sessionId} completed successfully - downloaded
       ${files.length} files, total size: ${totalLoaded} bytes`
    );
    await this.#recordDownload(downloadInfo);
    this.#completeDownload(sessionId, true);
  }

  /**
   * Records the model_download event of a download session that ended. Never
   * rejects.
   *
   * @param {object} downloadInfo - The session, as downloadModel creates it.
   * @param {string} downloadInfo.sessionId
   * @param {string} downloadInfo.engineId
   * @param {string} downloadInfo.taskName
   * @param {string} downloadInfo.model
   * @param {string} downloadInfo.revision
   */
  async #recordDownload({ sessionId, engineId, taskName, model, revision }) {
    try {
      const modelHub = await this.#getModelHub();
      await modelHub.endDownloadSession({
        engineId,
        model,
        revision,
        featureId: taskName,
        sessionId,
      });
    } catch (error) {
      lazy.console.error(`Failed to record download ${sessionId}:`, error);
    }
  }

  /**
   * @param {string} sessionId
   * @param {boolean} success
   * @param {string | null} [errorMessage]
   */
  #completeDownload(sessionId, success, errorMessage = null) {
    const downloadInfo = this.#activeDownloads.get(sessionId);
    if (!downloadInfo) {
      lazy.console.error(`Download session ${sessionId} not found`);
      return;
    }

    const { completionCallback, model, revision } = downloadInfo;

    lazy.console.debug(
      `Completing download session ${sessionId} for ${model}@${revision} - success: ${success}`
    );

    if (completionCallback) {
      try {
        if (success) {
          completionCallback.onSuccess(model, revision);
        } else {
          completionCallback.onError(errorMessage || "Unknown error");
        }
      } catch (e) {
        lazy.console.error("Error calling completion callback:", e);
      }
    }

    this.#activeDownloads.delete(sessionId);
  }

  /**
   * @param {string} engineId
   * @param {string} taskName
   * @param {string} model
   * @param {string} revision
   * @param {string} file
   * @returns {Promise<Blob>}
   */
  async getModelBlob(engineId, taskName, model, revision, file) {
    lazy.console.debug(
      `getModelBlob called for ${model}/${revision}/${file} with engine ${engineId} and task ${taskName}`
    );

    if (!engineId || !taskName || !model || !revision || !file) {
      lazy.console.error(
        "ERROR: Engine ID, task name, model, revision, and file must be provided"
      );
      throw new Error(
        "Engine ID, task name, model, revision, and file must be provided"
      );
    }

    try {
      const modelHub = await this.#getModelHub();
      const MODEL_HUB_ROOT_URL = Services.prefs.getStringPref(
        "browser.ml.modelHubRootUrl"
      );
      const MODEL_HUB_URL_TEMPLATE = Services.prefs.getStringPref(
        "browser.ml.modelHubUrlTemplate"
      );

      const sessionId = `${taskName}-${Date.now()}`;
      let result;
      try {
        result = await modelHub.getModelFileAsBlob({
          engineId,
          taskName,
          model,
          revision,
          file,
          modelHubRootUrl: MODEL_HUB_ROOT_URL,
          modelHubUrlTemplate: MODEL_HUB_URL_TEMPLATE,
          progressCallback: null,
          featureId: taskName,
          sessionId,
        });
      } finally {
        await this.#recordDownload({
          sessionId,
          engineId,
          taskName,
          model,
          revision,
        });
      }

      if (!result || !Array.isArray(result) || result.length < 1) {
        lazy.console.error(
          `ERROR: Invalid result from getModelFileAsBlob:`,
          result
        );
        throw new Error("Invalid result from getModelFileAsBlob");
      }

      const [blob] = result;

      if (!blob) {
        lazy.console.error("ERROR: No blob returned from getModelFileAsBlob");
        throw new Error("No blob returned");
      }

      return blob;
    } catch (error) {
      lazy.console.error(`[XPCOM] ERROR in getModelBlob:`, error, error.stack);
      throw error;
    }
  }
}
