#include "util.hpp"
#include "type.hpp"
#include "value.hpp"

#include <emscripten/bind.h>
#include <stdexcept>
#include <string>

#include "siplus/context.hxx"

Extras validateJsExtras(const emscripten::val& extras) {
    assert_typeof("extras", extras, "object");

    Extras ret;
    auto keys = emscripten::val::global("Object")
        .call<emscripten::val>("keys", extras);

    for(int i = 0; i < keys["length"].as<long>(); i++) {
        auto key = keys[i];
        assert_typeof("key of extras", key, "string");

        auto value = extras[key];
        ret[key.as<std::string>()] = jsToCpp(extras[key]);
    }

    return ret;
}

/**
 * @brief Parses a data context object in the format:
 * @code
 * { "default": any, "extra": Record<string, any> }
 *
 * @param[in] val The value to parse
 */
std::tuple<UnknownDataTypeContainer, Extras> validateJsContextOpts(
    const emscripten::val& val
) {
    UnknownDataTypeContainer defaultData;
    Extras extras;

    assert_typeof("opts", val, "object");

    if(val.hasOwnProperty("default")) {
        defaultData = jsToCpp(val["default"]);
    }

    if(val.hasOwnProperty("extra")) {
        extras = validateJsExtras(val["extra"]);
    }

    return { defaultData, extras };
}

SIPlus::ParseOpts get_opts_from_val(emscripten::val value) {
    SIPlus::ParseOpts opts;

    if(value.hasOwnProperty("globals")) {
        auto globals = value["globals"];
        assert_typeof("opts.globals", globals, "object");

        auto length = globals["length"];
        assert_typeof("opts.globals.length", length, "number");

        for(int i = 0; i < length.as<long>(); i++) {
            auto name = globals[i];
            assert_typeof(SIPlus::util::to_string("opts.globals[", i, "]"), name, "string");

            opts.globals.push_back(name.as<std::string>());
        }
    }

    return opts;
}

class EM_Template {
public:
    EM_Template(
        std::unique_ptr<Template> template_
    ) : template_(std::move(template_)) {}

    std::string
    construct(emscripten::val data, emscripten::val extras) {
        return template_->construct(jsToCpp(data), validateJsExtras(extras));
    }

    emscripten::val
    constructMany(emscripten::val value) {
        if(!value.isArray()) {
            auto msg = SIPlus::util::to_string(
                "Expected contexts to be Array. got ", 
                value.typeOf().as<std::string>()
            );

            throw std::runtime_error{msg};

        }

        auto arr = emscripten::val::array();
        for(auto jsContext : value) {
            auto [ data, extras ] = validateJsContextOpts(jsContext);
            auto result = template_->construct(data, extras);

            arr.call<void>("push", emscripten::val{result});
        }

        return arr;
    }

private:
    std::unique_ptr<Template> template_;
};

class EM_Expression {
public:
    EM_Expression(
        std::unique_ptr<Expression> retriever
    ) : expression_(std::move(retriever)) {}

    emscripten::val
    retrieve(emscripten::val data, emscripten::val extras) {
        auto result = expression_->invoke(jsToCpp(data), validateJsExtras(extras));

        return cppToJs(result);
    }

    emscripten::val
    retrieveMany(emscripten::val value) {
        if(!value.isArray()) {
            auto msg = SIPlus::util::to_string(
                "Expected contexts to be Array. got ", 
                value.typeOf().as<std::string>()
            );

            throw std::runtime_error{msg};

        }

        auto arr = emscripten::val::array();
        for(auto jsContext : value) {
            auto [ data, extras ]= validateJsContextOpts(jsContext);
            auto result = expression_->invoke(data, extras);

            arr.call<void>("push", cppToJs(result));
        }

        return arr;
    }

private:
    std::unique_ptr<Expression> expression_;
};

class EM_SIParserContext {
public:
    EM_SIParserContext(std::shared_ptr<SIPlus::SIPlusParserContext> context)
        : context_(context) {}

    void emplace_function(emscripten::val name, emscripten::val impl) {
        assert_typeof("name", name, "string");
        assert_typeof("impl", impl, "function");

        context_->emplace_function<JsFunctionImpl>(name.as<std::string>(), impl);
    }

private:
    std::shared_ptr<SIPlus::SIPlusParserContext> context_;
};

class EM_SIParser {
public:
    EM_SIParser() : parser_() { }

    EM_Expression
    get_expression(emscripten::val text, emscripten::val opts) {
        if(!text.isString()) {
            throw std::runtime_error{"expected first argument to be string. Got " + 
                text.typeOf().as<std::string>()};
        }

        return EM_Expression{
            parser_.get_expression(text.as<std::string>(), get_opts_from_val(opts))
        };
    }

    EM_Template
    get_interpolated(emscripten::val text, emscripten::val opts) {
        if(!text.isString()) {
            throw std::runtime_error{"expected first argument to be string. Got " + 
                text.typeOf().as<std::string>()};
        }

        return EM_Template{
            parser_.get_interpolation(text.as<std::string>(), get_opts_from_val(opts))
        };
    }

    EM_SIParserContext
    context() {
        return parser_.context().shared_from_this();;
    }

private:
    SIPlus::Parser parser_;
};

std::string getExceptionMessage(int eptr) {
    return reinterpret_cast<std::exception*>(eptr)->what();
}

EMSCRIPTEN_BINDINGS(siplus) {
    emscripten::function("siGetExceptionMessage", &getExceptionMessage);

    auto parser_class = emscripten::class_<EM_SIParser>("SIPlus")
        .constructor()
        .function("parseInterpolated", &EM_SIParser::get_interpolated)
        .function("parseExpression", &EM_SIParser::get_expression)
        .function("context", &EM_SIParser::context);

    auto context_class = emscripten::class_<EM_SIParserContext>("ParserContext")
        .function("addFunction", &EM_SIParserContext::emplace_function);

    auto expression_class = emscripten::class_<EM_Expression>("Expression")
        .function("retrieve", &EM_Expression::retrieve)
        .function("retrieveMany", &EM_Expression::retrieveMany);

    auto template_class = emscripten::class_<EM_Template>("Template")
        .function("construct", &EM_Template::construct)
        .function("constructMany", &EM_Template::constructMany);
}
