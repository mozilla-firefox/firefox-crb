/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.lib.ttsengine.android

import android.speech.tts.Voice as TtsVoice
import mozilla.components.concept.ttsvoice.Voice
import mozilla.components.concept.ttsvoice.VoiceProvider
import java.util.Locale

/** The voices of a platform engine, before they are narrowed down to the ones offered to the user. */
internal interface OfflineVoiceSource {
    /**
     * Returns the voices that are installed and read without a network connection, in no particular order.
     *
     * Suspends until the engine is ready, and returns an empty list when it failed to start.
     */
    suspend fun getAvailableOfflineVoices(): List<TtsVoice>
}

/**
 * [VoiceProvider] that offers the voices of [source] for a language, one per region and best first.
 */
internal class AndroidVoiceProvider(private val source: OfflineVoiceSource) : VoiceProvider {
    override suspend fun listVoices(languageTag: String): List<Voice> =
        offerableVoices(source.getAvailableOfflineVoices(), languageTag)
}

/*
 * Rank voices by quality first, then latency. Voices with same quality and latency are ranked by name as
 * the Tie break.
 */
private val voiceRanking: Comparator<TtsVoice> =
    compareByDescending<TtsVoice> { it.quality }.thenBy { it.latency }.thenBy { it.name }

private fun offerableVoices(offlineVoices: List<TtsVoice>, languageTag: String): List<Voice> {
    val localeByVoice = offlineVoices.associateWith { it.locale.normalized() }

    // Matched on a language range rather than by comparing the language strings, so that a tag too malformed to
    // parse is a language nothing matches instead of a parse failure.
    val ranges = languageRangeOrNull(Locale.forLanguageTag(languageTag).language) ?: return emptyList()
    val regions = Locale.filter(ranges, localeByVoice.values.toList()).toSet()

    return localeByVoice
        .filterValues { it in regions }
        .keys
        .sortedWith(voiceRanking)
        // The engines ship several near-identical voices per region, which would fill the list with rows the user
        // cannot tell apart, so each region is offered only by its best.
        .distinctBy { localeByVoice.getValue(it) }
        .map { Voice(id = it.name, locale = localeByVoice.getValue(it)) }
}

private fun languageRangeOrNull(language: String) = runCatching { Locale.LanguageRange.parse(language) }.getOrNull()

private val alpha3Languages: Map<String, String> by lazy {
    Locale.getISOLanguages().associateByNotNull { runCatching { Locale.forLanguageTag(it).isO3Language }.getOrNull() }
}

private val alpha3Regions: Map<String, String> by lazy {
    Locale.getISOCountries().associateByNotNull {
        runCatching { Locale.forLanguageTag("und-$it").isO3Country }.getOrNull()
    }
}

private inline fun Array<String>.associateByNotNull(key: (String) -> String?): Map<String, String> =
    mapNotNull { value ->
        key(value)?.takeIf { it.isNotEmpty() }?.let { it to value }
    }.toMap()

/**
 * Some engines, Samsung's among them, name the locale of a voice in three-letter codes and append the voice to it as a
 * variant, as in `spa_MEX_default`. Nothing matches those against a language tag, so they are rewritten to the
 * two-letter language and region the rest of the platform uses, dropping the variant.
 */
internal fun Locale.normalized(): Locale {
    val language = alpha3Languages[language] ?: language
    val region = alpha3Regions[country] ?: country
    if (language == this.language && region == country) {
        return this
    }

    return runCatching { Locale.Builder().setLanguage(language).setRegion(region).build() }.getOrDefault(this)
}
