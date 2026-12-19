/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

use std::collections::HashSet;

use selectors::attr::{CaseSensitivity, NamespaceConstraint};
use selectors::parser::{Combinator, Component, RelativeSelector, Selector};
use selectors::visitor::{SelectorListKind, SelectorVisitor};
use selectors::Element as _;
use selectors::SelectorList;
use style::dom::{TDocument, TElement, TNode};
use style::gecko::wrapper::GeckoElement;
use style::gecko_bindings::structs::Element;
use style::selector_parser::{NonTSPseudoClass, SelectorImpl};
use style::values::AtomIdent;
use style::{LocalName, Namespace};
use thin_vec::ThinVec;

use crate::{Predicate, SpeculationRule, SpeculationRuleSet};

/// What the result of matching document rule selectors can depend on, other
/// than the links themselves being inserted or removed. This mirrors what the
/// Stylist collects to decide whether it needs to snapshot an element.
#[derive(Debug, Default)]
pub struct SelectorDependencies {
    /// The attributes that attribute selectors depend on.
    pub attributes: HashSet<LocalName>,
    /// The class names and IDs that class and ID selectors depend on.
    pub classes: HashSet<AtomIdent>,
    pub ids: HashSet<AtomIdent>,
    pub summary: SelectorDependencySummary,
}

#[repr(C)]
#[derive(Debug, Default, Clone, Copy)]
pub struct SelectorDependencySummary {
    pub has_attribute_dependencies: bool,
    /// The ElementState bits any selector depends on.
    pub element_state: u64,
    /// The DocumentState bits any selector depends on.
    pub document_state: u64,
    pub custom_state: bool,
    /// Whether matching can depend on an element's siblings or descendants, so
    /// that inserting or removing any node can change the result.
    pub tree_structure: bool,
    /// Whether matching can depend on the contents of text nodes.
    pub text: bool,
}

impl SelectorDependencies {
    pub fn note_selector_list(&mut self, list: &SelectorList<SelectorImpl>) {
        for selector in list.slice() {
            selector.visit(&mut DependencyVisitor(self));
        }
        self.summary.has_attribute_dependencies =
            !self.attributes.is_empty() || !self.classes.is_empty() || !self.ids.is_empty();
    }

    /// Whether the element has any of the class names that class selectors
    /// depend on. Changing an element's classes can only change which elements
    /// match if this is true either before or after the change.
    pub fn element_has_class_dependency(&self, element: &Element) -> bool {
        if self.classes.is_empty() {
            return false;
        }
        let element = GeckoElement(element);
        let case_sensitivity = classes_and_ids_case_sensitivity(element);
        self.classes
            .iter()
            .any(|class| element.has_class(class, case_sensitivity))
    }

    /// Like element_has_class_dependency, but for IDs.
    pub fn element_has_id_dependency(&self, element: &Element) -> bool {
        if self.ids.is_empty() {
            return false;
        }
        let element = GeckoElement(element);
        let case_sensitivity = classes_and_ids_case_sensitivity(element);
        self.ids
            .iter()
            .any(|id| selectors::Element::has_id(&element, id, case_sensitivity))
    }
}

fn classes_and_ids_case_sensitivity(element: GeckoElement) -> CaseSensitivity {
    element
        .as_node()
        .owner_doc()
        .quirks_mode()
        .classes_and_ids_case_sensitivity()
}

impl SpeculationRuleSet {
    pub fn new(rules: ThinVec<SpeculationRule>) -> Self {
        let mut selector_dependencies = SelectorDependencies::default();
        for predicate in rules.iter().filter_map(|rule| rule.predicate.as_ref()) {
            predicate.note_selector_dependencies(&mut selector_dependencies);
        }
        Self {
            rules,
            selector_dependencies,
        }
    }
}

impl Predicate {
    fn note_selector_dependencies(&self, dependencies: &mut SelectorDependencies) {
        match self {
            Self::Conjunction(clauses) | Self::Disjunction(clauses) => clauses
                .iter()
                .for_each(|clause| clause.note_selector_dependencies(dependencies)),
            Self::Negation(clause) => clause.note_selector_dependencies(dependencies),
            Self::UrlPattern(_) => {}
            Self::Selector(selectors) => dependencies.note_selector_list(selectors),
        }
    }
}

struct DependencyVisitor<'a>(&'a mut SelectorDependencies);

impl<'a> DependencyVisitor<'a> {
    fn note_attribute(&mut self, name: &LocalName) {
        self.0.attributes.insert(name.clone());
    }
}

impl<'a> SelectorVisitor for DependencyVisitor<'a> {
    type Impl = SelectorImpl;

    fn visit_complex_selector(&mut self, combinator: Option<Combinator>) -> bool {
        if combinator.is_some_and(|c| c.is_sibling()) {
            self.0.summary.tree_structure = true;
        }
        true
    }

    fn visit_selector_list(
        &mut self,
        _: SelectorListKind,
        list: &[Selector<SelectorImpl>],
    ) -> bool {
        for selector in list {
            selector.visit(self);
        }
        true
    }

    fn visit_relative_selector_list(&mut self, list: &[RelativeSelector<SelectorImpl>]) -> bool {
        self.0.summary.tree_structure = true;
        for selector in list {
            selector.selector.visit(self);
        }
        true
    }

    fn visit_attribute_selector(
        &mut self,
        _: &NamespaceConstraint<&Namespace>,
        name: &LocalName,
        lower_name: &LocalName,
    ) -> bool {
        self.note_attribute(name);
        if name != lower_name {
            self.note_attribute(lower_name);
        }
        true
    }

    fn visit_simple_selector(&mut self, component: &Component<SelectorImpl>) -> bool {
        match *component {
            Component::ID(ref id) => {
                self.0.ids.insert(id.clone());
            }
            Component::Class(ref class) => {
                self.0.classes.insert(class.clone());
            }
            Component::Nth(_) | Component::NthOf(_) => self.0.summary.tree_structure = true,
            Component::Empty => {
                self.0.summary.tree_structure = true;
                self.0.summary.text = true;
            }
            Component::NonTSPseudoClass(ref pseudo_class) => match *pseudo_class {
                NonTSPseudoClass::CustomState(_) => self.0.summary.custom_state = true,
                NonTSPseudoClass::Lang(_) => self.note_attribute(&LocalName::from("lang")),
                NonTSPseudoClass::MozOnlyWhitespace => {
                    self.0.summary.tree_structure = true;
                    self.0.summary.text = true;
                }
                _ => {
                    self.0.summary.element_state |= pseudo_class.state_flag().bits();
                    self.0.summary.document_state |= pseudo_class.document_state_flag().bits();
                }
            },
            _ => {}
        }
        true
    }
}
