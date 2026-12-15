/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package mozilla.components.gradle.plugins

import com.android.build.api.variant.AndroidComponentsExtension
import com.android.build.gradle.LibraryPlugin
import com.charleskorn.kaml.Yaml
import kotlinx.serialization.Serializable
import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Plugin
import org.gradle.api.Project
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.provider.SetProperty
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.gradle.kotlin.dsl.withType

/**
 * Schema of the settings defaults YAML file.
 *
 * @property imports Fully qualified imports needed by the types and defaults of each scope.
 * @property settings The settings, in the order their constructor parameters are generated.
 */
@Serializable
data class SettingsDefinitions(
    val imports: Map<String, List<String>> = emptyMap(),
    val settings: List<SettingDefinition>,
)

/**
 * A single setting.
 *
 * @property name The name of the overridden property.
 * @property type The Kotlin type of the property.
 * @property default A Kotlin expression used as the default value.
 * @property scope The scope the setting belongs to, e.g. `base` or `engine`.
 * @property provider If set, the property is a read-only value computed by a `() -> type` constructor parameter
 * of this name, and [default] is the default of that parameter.
 */
@Serializable
data class SettingDefinition(
    val name: String,
    val type: String,
    val default: String,
    val scope: String = "base",
    val provider: String? = null,
)

/**
 * Generates a data class providing default values for settings declared in a YAML file.
 */
abstract class GenerateSettingsTask : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val sourceFile: RegularFileProperty

    @get:Input
    abstract val packageName: Property<String>

    @get:Input
    abstract val className: Property<String>

    @get:Input
    abstract val superClass: Property<String>

    @get:Input
    abstract val classDoc: Property<String>

    @get:Input
    abstract val scopes: SetProperty<String>

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val source = sourceFile.get().asFile
        val definitions = try {
            Yaml.default.decodeFromString(SettingsDefinitions.serializer(), source.readText())
        } catch (e: Exception) {
            throw GradleException("Failed to parse settings defaults from ${source.path}: ${e.message}", e)
        }

        val pkg = packageName.get()
        val selectedScopes = scopes.get()
        val settings = definitions.settings.filter { it.scope in selectedScopes }
        val duplicates = settings.groupBy { it.name }.filterValues { it.size > 1 }.keys
        if (duplicates.isNotEmpty()) {
            throw GradleException("Duplicate settings in ${source.path}: $duplicates")
        }

        val imports = selectedScopes
            .flatMap { definitions.imports[it].orEmpty() }
            .filter { it.substringBeforeLast('.') != pkg }
            .toSortedSet()

        val destination = outputDir.file("${pkg.replace('.', '/')}/${className.get()}.kt").get().asFile
        destination.parentFile.mkdirs()
        destination.writeText(render(pkg, imports, settings))
    }

    private fun render(pkg: String, imports: Set<String>, settings: List<SettingDefinition>) = buildString {
        appendLine(LICENSE_HEADER)
        appendLine()
        appendLine("package $pkg")
        appendLine()
        if (imports.isNotEmpty()) {
            imports.forEach { appendLine("import $it") }
            appendLine()
        }
        appendLine("/** ${classDoc.get()} */")
        appendLine("data class ${className.get()}(")
        settings.forEach {
            if (it.provider != null) {
                appendLine("    val ${it.provider}: () -> ${it.type} = ${it.default},")
            } else {
                appendLine("    override var ${it.name}: ${it.type} = ${it.default},")
            }
        }
        val computed = settings.filter { it.provider != null }
        if (computed.isEmpty()) {
            appendLine(") : ${superClass.get()}()")
        } else {
            appendLine(") : ${superClass.get()}() {")
            computed.forEachIndexed { index, it ->
                if (index > 0) appendLine()
                appendLine("    override val ${it.name}: ${it.type}")
                appendLine("        get() = ${it.provider}()")
            }
            appendLine("}")
        }
    }

    companion object {
        private val LICENSE_HEADER = """
            /* This Source Code Form is subject to the terms of the Mozilla Public
             * License, v. 2.0. If a copy of the MPL was not distributed with this
             * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

            // Generated by mozac.SettingsGeneratorPlugin. Do not edit.
        """.trimIndent()
    }
}

/**
 * Configuration of the generated settings defaults class.
 */
abstract class SettingsGeneratorExtension {
    abstract val sourceFile: RegularFileProperty
    abstract val packageName: Property<String>
    abstract val className: Property<String>
    abstract val superClass: Property<String>
    abstract val classDoc: Property<String>
    abstract val scopes: SetProperty<String>
}

class SettingsGeneratorPlugin : Plugin<Project> {
    override fun apply(project: Project) {
        project.plugins.withType<LibraryPlugin>().configureEach {
            val extension = project.extensions.create("settingsGenerator", SettingsGeneratorExtension::class.java)
            extension.className.convention("DefaultSettings")
            extension.superClass.convention("Settings")

            val generateTaskProvider = project.tasks.register(
                "generateSettings",
                GenerateSettingsTask::class.java,
            ) {
                sourceFile.set(extension.sourceFile)
                packageName.set(extension.packageName)
                className.set(extension.className)
                superClass.set(extension.superClass)
                classDoc.set(extension.classDoc)
                scopes.set(extension.scopes)
                outputDir.set(project.layout.buildDirectory.dir("generated/source/settingsGenerator"))
            }

            val androidComponents = project.extensions.getByType(AndroidComponentsExtension::class.java)
            androidComponents.onVariants(androidComponents.selector().all()) { variant ->
                variant.sources.java?.addGeneratedSourceDirectory(
                    generateTaskProvider,
                    GenerateSettingsTask::outputDir,
                )
            }
        }
    }
}
