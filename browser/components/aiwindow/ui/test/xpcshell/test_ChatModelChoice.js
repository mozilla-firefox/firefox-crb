/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

do_get_profile();

const {
  FALLBACK_MODELS,
  getModelForChoice,
  getAllModelsData,
  getCachedModelsData,
  getCurrentModelName,
  getRemoteClient,
  FEATURE_MAJOR_VERSIONS,
  MODEL_FEATURES,
} = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/Utils.sys.mjs"
);

const { PromptRecordsTestUtils } = ChromeUtils.importESModule(
  "resource://testing-common/PromptRecordsTestUtils.sys.mjs"
);

const MODEL_CHOICE_PREF = "browser.smartwindow.firstrun.modelChoice";

describe("Smart Window chat model choice", () => {
  describe("getCachedModelsData and getCurrentModelName", () => {
    const rsModelRecords = [
      {
        kind: "params",
        feature: "chat",
        version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.13`, // RS only loads the current major version for chat
        model: "gemini-rs-model",
        model_choice_id: "1",
        owner_name: "Google",
      },
    ];

    describe("with model choice 1 selected", () => {
      beforeEach(() => {
        Services.prefs.setStringPref(MODEL_CHOICE_PREF, "1");
      });

      afterEach(() => {
        Services.prefs.clearUserPref(MODEL_CHOICE_PREF);
      });

      // Runs first: the models cache stays empty until something fetches it.
      it("should return the fallback models before the first fetch", () => {
        Assert.deepEqual(
          getCachedModelsData(),
          FALLBACK_MODELS,
          "Should return FALLBACK_MODELS before getAllModelsData has been called"
        );
        Assert.equal(
          getCurrentModelName(),
          FALLBACK_MODELS[1].model,
          "Should return fallback model name for choice 1"
        );
      });

      it("should return the served model name once the records sync", async () => {
        await PromptRecordsTestUtils.serve(rsModelRecords);

        Assert.equal(
          getCurrentModelName(),
          "gemini-rs-model",
          "Should return rs model name for choice 1 once the records sync"
        );
      });
    });

    it("should return the served data after getAllModelsData fetches it", async () => {
      await PromptRecordsTestUtils.serve(rsModelRecords);

      await getAllModelsData();

      const result = getCachedModelsData();
      Assert.equal(
        result["1"].model,
        "gemini-rs-model",
        "Should return RS-resolved data after getAllModelsData has been called"
      );
    });

    it("should return an empty model name when no choice is set", () => {
      Services.prefs.clearUserPref(MODEL_CHOICE_PREF);
      Assert.equal(
        getCurrentModelName(),
        "",
        "Should return empty string when no model choice is set"
      );
    });

    it("should refresh the cache when the records sync", async () => {
      const initialRecords = [
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.1`,
          model: "initial-model",
          model_choice_id: "1",
          owner_name: "Google",
        },
      ];
      const updatedRecords = [
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.2`,
          model: "updated-model",
          model_choice_id: "1",
          owner_name: "Google",
        },
      ];
      const get = await PromptRecordsTestUtils.serve(initialRecords);
      Assert.equal(
        getCachedModelsData()["1"].model,
        "initial-model",
        "cache has initial data"
      );

      get.resolves(updatedRecords);
      await getRemoteClient().emit("sync", {
        data: { current: updatedRecords },
      });

      Assert.equal(
        getCachedModelsData()["1"].model,
        "updated-model",
        "cache updated with new data after sync"
      );
    });
  });

  describe("getModelForChoice", () => {
    it("should return the served model details for the choice", async () => {
      const fakeRecords = [
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.19`,
          model: "qwen3-235b-a22b-instruct-2507-maas",
          model_choice_id: "2",
          owner_name: "Alibaba",
          is_default: true,
        },
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.13`,
          model: "gemini-3.1-flash-lite",
          model_choice_id: "1",
          owner_name: "Google",
          model_details: {
            model: "gemini-3.1-flash-lite",
            ownerName: "Google",
            labelId: "fast",
            shortName: "Gemini 3.1 Flash Lite",
            brandName: "Gemini",
          },
        },
      ];

      await PromptRecordsTestUtils.serve(fakeRecords);

      const result = await getModelForChoice("1");

      Assert.deepEqual(
        result,
        {
          model: "gemini-3.1-flash-lite",
          ownerName: "Google",
          labelId: "fast",
          shortName: "Gemini 3.1 Flash Lite",
          brandName: "Gemini",
        },
        "Should return correct model data for choice 1"
      );
    });

    it("should fall back when no record matches the choice", async () => {
      await PromptRecordsTestUtils.serve([]);

      const result = await getModelForChoice("1");

      Assert.deepEqual(
        result,
        {
          model: "gemini-3.1-flash-lite",
          ownerName: "Google",
          labelId: "fast",
          shortName: "Gemini 3.1 Flash Lite",
          brandName: "Gemini",
        },
        "Should return fallback data for choice 1"
      );
    });

    it("should return the custom model for choice 0", async () => {
      const result = await getModelForChoice("0");

      Assert.deepEqual(
        result,
        { model: "custom-model", ownerName: "", labelId: "custom" },
        "Should return custom model data for choice 0"
      );
    });
  });

  describe("getAllModelsData", () => {
    it("should return every choice with the served model details", async () => {
      const fakeRecords = [
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.19`,
          model: "qwen3-235b-a22b-instruct-2507-maas",
          model_choice_id: "2",
          owner_name: "Alibaba",
          is_default: true,
          model_details: {
            model: "qwen3-235b-a22b-instruct-2507-maas",
            ownerName: "Alibaba",
            labelId: "allpurpose",
            shortName: "Qwen 3 235B",
            brandName: "Qwen",
          },
        },
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.13`,
          model: "gemini-3.1-flash-lite",
          model_choice_id: "1",
          owner_name: "Google",
          model_details: {
            model: "gemini-3.1-flash-lite",
            ownerName: "Google",
            labelId: "fast",
            shortName: "Gemini 3.1 Flash Lite",
            brandName: "Gemini",
          },
        },
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.10`,
          model: "mistral-small-2603",
          model_choice_id: "3",
          owner_name: "Mistral",
          model_details: {
            model: "mistral-small-2603",
            ownerName: "Mistral",
            labelId: "personal",
            shortName: "Mistral Small 4",
            brandName: "Mistral",
          },
        },
      ];

      await PromptRecordsTestUtils.serve(fakeRecords);

      const result = await getAllModelsData();
      Assert.deepEqual(
        result,
        {
          0: { model: "custom-model", ownerName: "", labelId: "custom" },
          1: {
            model: "gemini-3.1-flash-lite",
            ownerName: "Google",
            labelId: "fast",
            shortName: "Gemini 3.1 Flash Lite",
            brandName: "Gemini",
          },
          2: {
            model: "qwen3-235b-a22b-instruct-2507-maas",
            ownerName: "Alibaba",
            labelId: "allpurpose",
            shortName: "Qwen 3 235B",
            brandName: "Qwen",
          },
          3: {
            model: "mistral-small-2603",
            ownerName: "Mistral",
            labelId: "personal",
            shortName: "Mistral Small 4",
            brandName: "Mistral",
          },
          4: { model: "auto", ownerName: "", labelId: "auto" },
        },
        "Should return all model choices with correct data"
      );
    });

    it("should fill the choices missing from the records with fallbacks", async () => {
      const fakeRecords = [
        {
          kind: "params",
          feature: "chat",
          version: `${FEATURE_MAJOR_VERSIONS[MODEL_FEATURES.CHAT]}.19`,
          model: "gemini-3.1-flash-lite",
          model_choice_id: "1",
          owner_name: "Google",
          model_details: {
            model: "gemini-3.1-flash-lite",
            ownerName: "Google",
            labelId: "fast",
            shortName: "Gemini 3.1 Flash Lite",
            brandName: "Gemini",
          },
        },
      ];

      await PromptRecordsTestUtils.serve(fakeRecords);

      const result = await getAllModelsData();
      Assert.deepEqual(
        result,
        {
          0: { model: "custom-model", ownerName: "", labelId: "custom" },
          1: {
            model: "gemini-3.1-flash-lite",
            ownerName: "Google",
            labelId: "fast",
            shortName: "Gemini 3.1 Flash Lite",
            brandName: "Gemini",
          },
          2: {
            model: "qwen3-235b-a22b-instruct-2507-maas",
            ownerName: "Alibaba",
            labelId: "allpurpose",
            shortName: "Qwen 3 235B",
            brandName: "Qwen",
          },
          3: {
            model: "mistral-small-2603",
            ownerName: "Mistral",
            labelId: "personal",
            shortName: "Mistral Small 4",
            brandName: "Mistral",
          },
          4: { model: "auto", ownerName: "", labelId: "auto" },
        },
        "Should return all model choices with correct data"
      );
    });
  });
});
