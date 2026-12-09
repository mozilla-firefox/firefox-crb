/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.tooling.detekt.acorn

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import org.jetbrains.kotlin.psi.KtCallExpression
import org.jetbrains.kotlin.psi.KtImportDirective
import org.jetbrains.kotlin.psi.KtValueArgument
import org.jetbrains.kotlin.psi.KtValueArgumentList
import org.jetbrains.kotlin.psi.psiUtil.getParentOfType

/** Verifies that padding, `Spacer` sizes and `Arrangement.spacedBy` spacing use Acorn design system spacing tokens. */
class AcornPaddingRule(config: Config = Config.empty) : Rule(config) {
    private val namedParameterRegex = "^[a-zA-Z0-9]+ =".toRegex()
    private val dpRegex = ".[d,D]p$".toRegex()
    override val issue: Issue
        get() =
            Issue(
                id = "HardcodedPaddingUsage",
                severity = Severity.Maintainability,
                description =
                    "Hardcoded Dp padding and spacing values are prohibited.  Please use Acorn spacing tokens.",
                debt = Debt.FIVE_MINS,
            )

    private val allowedValues: List<String>
        get() =
            valueOrDefault(
                "allowedValues",
                listOf("0", "0f", "1", "1f", "2", "2f"),
            )

    private val spacerSizeModifiers =
        setOf("height", "width", "size", "requiredHeight", "requiredWidth", "requiredSize")

    /**
     * Returns true if this is an argument of padding() or PaddingValues(). A padding() argument that wraps
     * PaddingValues() is excluded, since the PaddingValues() call is checked on its own and would be reported twice.
     *
     * @param callee The name of the call this argument is passed to.
     */
    private fun KtValueArgument.isPaddingArgument(callee: String?): Boolean {
        return (callee == "padding" && !this.text.contains("PaddingValues")) || callee == "PaddingValues"
    }

    /**
     * Returns true if this is a size modifier call (e.g. height() or width()) whose nearest enclosing call is a Spacer,
     * such as `height(16.dp)` in `Spacer(Modifier.height(16.dp))`.
     */
    private fun KtCallExpression.isSpacerSizeModifier(): Boolean {
        return calleeExpression?.text in spacerSizeModifiers &&
            getParentOfType<KtCallExpression>(true)?.calleeExpression?.text == "Spacer"
    }

    override fun visitValueArgumentList(list: KtValueArgumentList) {
        super.visitValueArgumentList(list)
        // Skip import statements
        if (list.getParentOfType<KtImportDirective>(false) != null) return

        val call = list.parent as? KtCallExpression ?: return
        val callee = call.calleeExpression?.text
        val isSpacing = callee == "spacedBy" || call.isSpacerSizeModifier()

        // Find a hardcoded Dp padding or spacing argument
        list.arguments
            .filter { it.text.contains(".Dp", ignoreCase = true) }
            .forEach {
                val value = it.text.replaceFirst(namedParameterRegex, "").replaceFirst(dpRegex, "").trim()
                if ((isSpacing || it.isPaddingArgument(callee)) && value !in allowedValues) {
                    report(
                        CodeSmell(
                            issue = issue,
                            entity = Entity.Companion.from(if (isSpacing) call else list),
                            message = "Hardcoded padding '$value.dp' detected",
                        )
                    )
                }
            }
    }
}
