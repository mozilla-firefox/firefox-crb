/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

//! [If expressions][if]
//!
//! [if]: https://drafts.csswg.org/css-values-5/#if-notation

use crate::derives::*;
use crate::dom::AttributeTracker;
use crate::media_queries::MediaConditionTest;
use crate::parser::{Parse, ParserContext};
use crate::queries::boolean_expression::{BooleanExpr, BooleanExprTest};
use crate::queries::style::StyleQueryTest;
use crate::stylesheets::CustomMediaEvaluator;
use crate::values::computed;
use cssparser::Parser;
use selectors::kleene_value::KleeneValue;
use smallvec::SmallVec;
use style_traits::ParseError;

/// Represents a if-test for CSS if notation.
///
/// https://drafts.csswg.org/css-values-5/#typedef-if-test
#[derive(Clone, Debug, MallocSizeOf, PartialEq, ToShmem)]
pub enum IfTestCondition {
    /// Media query test.
    MediaConditionTest(MediaConditionTest),
    /// Style query test.
    StyleQueryTest(StyleQueryTest),
    // TODO: style::stylesheets::supports_rule::SupportsCondition must be
    // updated to use BooleanExprTest. See Bug 2107046.
    // SupportsCondition(SupportsCondition),
}

impl Parse for IfTestCondition {
    fn parse(ctx: &ParserContext, input: &mut Parser) -> Result<Self, ParseError> {
        if let Ok(test) = input.try_parse(|i| MediaConditionTest::parse(ctx, i)) {
            return Ok(IfTestCondition::MediaConditionTest(test));
        }
        // TODO SupportsCondition
        let test = StyleQueryTest::parse(ctx, input)?;
        Ok(IfTestCondition::StyleQueryTest(test))
    }
}

impl BooleanExprTest for IfTestCondition {
    fn evaluate(
        &self,
        ctx: &computed::Context,
        custom: &mut CustomMediaEvaluator,
        attribute_tracker: &mut AttributeTracker,
    ) -> KleeneValue {
        match self {
            IfTestCondition::MediaConditionTest(test) => {
                test.evaluate(ctx, custom, attribute_tracker)
            },
            IfTestCondition::StyleQueryTest(test) => test.evaluate(ctx, custom, attribute_tracker),
        }
    }
}

/// boolean-expr<if-test>
///
/// https://drafts.csswg.org/css-values-5/#funcdef-if
pub type IfTest = BooleanExpr<IfTestCondition>;

/// if-condition, which is either a boolean-expr<if-test>, or [else][else]
///
/// https://drafts.csswg.org/css-values-5/#typedef-if-condition
/// [else]: https://drafts.csswg.org/css-values-5/#valdef-if-else
#[derive(Clone, Debug, MallocSizeOf, PartialEq, ToShmem)]
pub enum IfCondition {
    /// boolean-expr<if-test> test.
    IfTest(IfTest),
    /// else, always evaluates to true.
    ///
    /// https://drafts.csswg.org/css-values-5/#valdef-if-else
    Else,
}

impl Parse for IfCondition {
    fn parse(ctx: &ParserContext, input: &mut Parser) -> Result<Self, ParseError> {
        if let Ok(test) = input.try_parse(|i| IfTest::parse(ctx, i)) {
            return Ok(IfCondition::IfTest(test));
        }
        input.expect_ident_matching("else")?;
        Ok(IfCondition::Else)
    }
}

impl BooleanExprTest for IfCondition {
    fn evaluate(
        &self,
        ctx: &computed::Context,
        custom: &mut CustomMediaEvaluator,
        attribute_tracker: &mut AttributeTracker,
    ) -> KleeneValue {
        match self {
            IfCondition::IfTest(test) => test.evaluate(ctx, custom, attribute_tracker),
            IfCondition::Else => KleeneValue::True,
        }
    }
}

/// if() branch
///
/// https://drafts.csswg.org/css-values-5/#typedef-if-branch
#[derive(Clone, Debug, MallocSizeOf, PartialEq, ToShmem)]
pub struct IfBranch<T> {
    cond: IfCondition,
    value: T,
}

/// if()  function.
///
/// https://drafts.csswg.org/css-values-5/#funcdef-if
#[derive(Clone, Debug, MallocSizeOf, PartialEq, ToShmem)]
pub struct IfFunc<T>(SmallVec<[IfBranch<T>; 1]>);
