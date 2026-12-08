/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <memory>

#include "gtest/gtest.h"

#include "mozilla/_ipdltest/TestTaintedFields.h"

namespace mozilla::_ipdltest {

// Owned by the component that defines PrincipalArgs, and reused by every
// struct that embeds it.
class PrincipalArgsValidatorImpl final : public PrincipalArgsValidator {
 public:
  explicit PrincipalArgsValidatorImpl(const nsCString& aAllowedOrigin)
      : mAllowedOrigin(aAllowedOrigin) {}

  bool ValidateOrigin(const TaintedOrigin& aOrigin) override {
    return aOrigin.spec() == mAllowedOrigin;
  }

 private:
  const nsCString& mAllowedOrigin;
};

class PrincipalOrNoneValidatorImpl final : public PrincipalOrNoneValidator {
 public:
  explicit PrincipalOrNoneValidatorImpl(const nsCString& aAllowedOrigin)
      : mPrincipalArgsValidator(aAllowedOrigin) {}

  PrincipalArgsValidator& ValidatorForPrincipalArgs() override {
    return mPrincipalArgsValidator;
  }

 private:
  PrincipalArgsValidatorImpl mPrincipalArgsValidator;
};

class LoadArgsValidatorImpl final : public LoadArgsValidator {
 public:
  explicit LoadArgsValidatorImpl(const nsCString& aAllowedOrigin)
      : mAllowedOrigin(aAllowedOrigin),
        mPrincipalArgsValidator(mAllowedOrigin),
        mPrincipalOrNoneValidator(mAllowedOrigin) {}

  bool ValidateTriggering(const TaintedOrigin& aOrigin) override {
    ++mTriggeringChecks;
    return aOrigin.spec() == mAllowedOrigin;
  }
  PrincipalArgsValidator& ValidatorForLoading() override {
    return mPrincipalArgsValidator;
  }
  PrincipalArgsValidator& ValidatorForRedirectChain() override {
    return mPrincipalArgsValidator;
  }
  PrincipalOrNoneValidator& ValidatorForTopLevel() override {
    return mPrincipalOrNoneValidator;
  }

  nsCString mAllowedOrigin;
  PrincipalArgsValidatorImpl mPrincipalArgsValidator;
  PrincipalOrNoneValidatorImpl mPrincipalOrNoneValidator;
  int mTriggeringChecks = 0;
};

struct MissingHookValidator : public LoadArgsValidator {
  bool ValidateTriggering(const TaintedOrigin&) override { return true; }
  PrincipalArgsValidator& ValidatorForLoading() override { MOZ_CRASH(); }
  PrincipalArgsValidator& ValidatorForRedirectChain() override { MOZ_CRASH(); }
};

static_assert(std::is_abstract_v<MissingHookValidator>);

static LoadArgs MakeLoadArgs(const char* aRedirectOrigin,
                             const char* aTopLevelOrigin) {
  nsTArray<PrincipalArgs> chain;
  chain.AppendElement(PrincipalArgs{TaintedOrigin{"https://a.test"_ns}, 0});
  chain.AppendElement(
      PrincipalArgs{TaintedOrigin{nsCString(aRedirectOrigin)}, 0});
  return LoadArgs{TaintedOrigin{"https://a.test"_ns},
                  Some(PrincipalArgs{TaintedOrigin{"https://a.test"_ns}, 1}),
                  std::move(chain),
                  PrincipalOrNone{PrincipalArgs{
                      TaintedOrigin{nsCString(aTopLevelOrigin)}, 2}},
                  "https://a.test/page"_ns};
}

TEST(IPDLTaintedFields, AllValid)
{
  LoadArgsValidatorImpl validator("https://a.test"_ns);
  auto result = ValidateTaintedFields(
      Tainted<LoadArgs>(MakeLoadArgs("https://a.test", "https://a.test")),
      validator);
  ASSERT_TRUE(result.isOk());
  LoadArgs args = result.unwrap();
  EXPECT_EQ(args.url(), "https://a.test/page"_ns);
  EXPECT_EQ(args.redirectChain().Length(), 2u);
  EXPECT_EQ(validator.mTriggeringChecks, 1);
}

TEST(IPDLTaintedFields, InvalidArrayElement)
{
  LoadArgsValidatorImpl validator("https://a.test"_ns);
  auto result = ValidateTaintedFields(
      Tainted<LoadArgs>(MakeLoadArgs("https://evil.test", "https://a.test")),
      validator);
  ASSERT_TRUE(result.isErr());
  EXPECT_EQ(result.unwrapErr(),
            "LoadArgs.redirectChain > PrincipalArgs.origin"_ns);
}

TEST(IPDLTaintedFields, InvalidUnionVariant)
{
  LoadArgsValidatorImpl validator("https://a.test"_ns);
  auto result = ValidateTaintedFields(
      Tainted<LoadArgs>(MakeLoadArgs("https://a.test", "https://evil.test")),
      validator);
  ASSERT_TRUE(result.isErr());
  EXPECT_EQ(result.unwrapErr(),
            "LoadArgs.topLevel > PrincipalOrNone.PrincipalArgs > "
            "PrincipalArgs.origin"_ns);
}

TEST(IPDLTaintedFields, InvalidLeaf)
{
  LoadArgsValidatorImpl validator("https://b.test"_ns);
  auto result = ValidateTaintedFields(
      Tainted<LoadArgs>(MakeLoadArgs("https://b.test", "https://b.test")),
      validator);
  ASSERT_TRUE(result.isErr());
  EXPECT_EQ(result.unwrapErr(), "LoadArgs.triggering"_ns);
}

TEST(IPDLTaintedFields, UntaintedUnionVariant)
{
  LoadArgs args = MakeLoadArgs("https://a.test", "https://a.test");
  args.topLevel() = 0;
  LoadArgsValidatorImpl validator("https://a.test"_ns);
  EXPECT_TRUE(
      ValidateTaintedFields(Tainted<LoadArgs>(std::move(args)), validator)
          .isOk());
}

TEST(IPDLTaintedFields, Array)
{
  auto makeArray = [](const char* aSecondOrigin) {
    nsTArray<PrincipalArgs> array;
    array.AppendElement(PrincipalArgs{TaintedOrigin{"https://a.test"_ns}, 0});
    array.AppendElement(
        PrincipalArgs{TaintedOrigin{nsCString(aSecondOrigin)}, 0});
    return array;
  };

  nsCString allowed("https://a.test"_ns);
  PrincipalArgsValidatorImpl validator(allowed);

  auto valid = ValidateTaintedFields(
      Tainted<nsTArray<PrincipalArgs>>(makeArray("https://a.test")), validator);
  ASSERT_TRUE(valid.isOk());
  EXPECT_EQ(valid.unwrap().Length(), 2u);

  auto invalid = ValidateTaintedFields(
      Tainted<nsTArray<PrincipalArgs>>(makeArray("https://evil.test")),
      validator);
  ASSERT_TRUE(invalid.isErr());
  EXPECT_EQ(invalid.unwrapErr(), "PrincipalArgs.origin"_ns);
}

TEST(IPDLTaintedFields, Maybe)
{
  nsCString allowed("https://a.test"_ns);
  PrincipalArgsValidatorImpl validator(allowed);

  auto nothing = ValidateTaintedFields(Tainted<Maybe<PrincipalArgs>>(Nothing()),
                                       validator);
  ASSERT_TRUE(nothing.isOk());
  EXPECT_TRUE(nothing.unwrap().isNothing());

  auto valid = ValidateTaintedFields(
      Tainted<Maybe<PrincipalArgs>>(
          Some(PrincipalArgs{TaintedOrigin{"https://a.test"_ns}, 0})),
      validator);
  ASSERT_TRUE(valid.isOk());
  EXPECT_TRUE(valid.unwrap().isSome());

  auto invalid = ValidateTaintedFields(
      Tainted<Maybe<PrincipalArgs>>(
          Some(PrincipalArgs{TaintedOrigin{"https://evil.test"_ns}, 0})),
      validator);
  ASSERT_TRUE(invalid.isErr());
  EXPECT_EQ(invalid.unwrapErr(), "PrincipalArgs.origin"_ns);
}

TEST(IPDLTaintedFields, UniquePtr)
{
  nsCString allowed("https://a.test"_ns);
  PrincipalArgsValidatorImpl validator(allowed);

  auto valid = ValidateTaintedFields(
      Tainted<UniquePtr<PrincipalArgs>>(std::make_unique<PrincipalArgs>(
          TaintedOrigin{"https://a.test"_ns}, 0)),
      validator);
  ASSERT_TRUE(valid.isOk());
  EXPECT_TRUE(valid.unwrap());

  auto invalid = ValidateTaintedFields(
      Tainted<UniquePtr<PrincipalArgs>>(std::make_unique<PrincipalArgs>(
          TaintedOrigin{"https://evil.test"_ns}, 0)),
      validator);
  ASSERT_TRUE(invalid.isErr());
  EXPECT_EQ(invalid.unwrapErr(), "PrincipalArgs.origin"_ns);
}

class OriginTreeValidatorImpl final : public OriginTreeValidator,
                                      public OriginTreeNodeValidator {
 public:
  explicit OriginTreeValidatorImpl(const nsCString& aAllowedOrigin)
      : mAllowedOrigin(aAllowedOrigin) {}

  bool ValidateTaintedOrigin(const TaintedOrigin& aOrigin) override {
    return aOrigin.spec() == mAllowedOrigin;
  }
  OriginTreeNodeValidator& ValidatorForOriginTreeNode() override {
    return *this;
  }
  OriginTreeValidator& ValidatorForChildren() override { return *this; }

 private:
  nsCString mAllowedOrigin;
};

TEST(IPDLTaintedFields, Recursive)
{
  auto makeTree = [](const char* aLeafOrigin) {
    nsTArray<OriginTree> inner;
    inner.AppendElement(TaintedOrigin{"https://a.test"_ns});
    inner.AppendElement(TaintedOrigin{nsCString(aLeafOrigin)});
    nsTArray<OriginTree> outer;
    outer.AppendElement(TaintedOrigin{"https://a.test"_ns});
    outer.AppendElement(OriginTreeNode{std::move(inner)});
    return OriginTree{OriginTreeNode{std::move(outer)}};
  };

  OriginTreeValidatorImpl validator("https://a.test"_ns);
  EXPECT_TRUE(ValidateTaintedFields(
                  Tainted<OriginTree>(makeTree("https://a.test")), validator)
                  .isOk());
  auto result = ValidateTaintedFields(
      Tainted<OriginTree>(makeTree("https://evil.test")), validator);
  ASSERT_TRUE(result.isErr());
  EXPECT_EQ(result.unwrapErr(),
            "OriginTree.OriginTreeNode > OriginTreeNode.children > "
            "OriginTree.OriginTreeNode > OriginTreeNode.children > "
            "OriginTree.TaintedOrigin"_ns);
}

}  // namespace mozilla::_ipdltest
