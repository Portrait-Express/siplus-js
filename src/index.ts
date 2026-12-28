const Module = require("../lib/siplus_js.js");

export interface FunctionRetriever {
    (value: any, parent: any, ...parameters: any[]): any;
}

export type SIPlusParseOpts = {
    globals?: string[]
}

export type SIPlusInvokeOpts = {
    default: any,
    extra?: { [key: string]: any }
}

declare interface M_SIPlusParser {
    parseInterpolated(value: string, opts: SIPlusParseOpts): M_Template;
    parseExpression(value: string, opts: SIPlusParseOpts): M_Expression;
    context(): M_ParserContext;
    delete(): void;
}

declare interface M_ParserContext {
    addFunction(name: string, func: FunctionRetriever): void;
    delete(): void;
}

declare interface M_InvocationContext {
    defaultData(): any;
    delete(): void;
}

declare interface M_ValueRetriever {
    retrieve(context: M_InvocationContext): any;
    delete(): void;
}

declare interface M_Expression {
    retrieve(data: any, extras: Record<string, any>): any;
    retrieveMany(data: SIPlusInvokeOpts[]): any[];
    delete(): void;
}

declare interface M_Template {
    construct(data: any, extras: Record<string, any>): string;
    constructMany(data: SIPlusInvokeOpts[]): string[];
    delete(): void;
}

type SIPlusModule = {
    incrementExceptionRefcount: (e: any) => void,
    decrementExceptionRefcount: (e: any) => void,
    getExceptionMessage: (e: any) => string,
    getCppExceptionThrownObjectFromWebAssemblyException: (e: any) => number,
    siGetExceptionMessage: (e: number) => string,
    getCppExceptionTag: (e: any) => any,
    SIPlus: new () => M_SIPlusParser;
    InvocationContext: new () => M_InvocationContext,
    ValueRetriever: new () => M_ValueRetriever,
    Expression: new () => M_Expression,
    Template: new () => M_Template,
    doLeakCheck: () => void
};

var module: SIPlusModule|null = null;

export type SIPlusLibraryOpts = {
    locateFile?: (path: string) => string,
    wasmBinary?: Uint8Array
}

export async function siplus(opts?: SIPlusLibraryOpts): Promise<SIPlus> {
    if(!module) {
        if(opts?.wasmBinary) {
            Module['wasmBinary'] = opts.wasmBinary;
        }

        module = await Module(opts);
    }

    return new SIPlusImpl();
}

export interface Template extends Disposable {
    construct(data: any, extras?: Record<string, any>): string;
    constructMany(data: SIPlusInvokeOpts[]): string[];
    delete(): void;
}

export interface Expression extends Disposable {
    retrieve(data: any, extras?: Record<string, any>): any;
    retrieveMany(data: SIPlusInvokeOpts[]): any[];
    delete(): void;
}

export interface SIPlusParserContext extends Disposable {
    addFunction(name: string, func: FunctionRetriever): void;
    delete(): void;
}

export interface SIPlus extends Disposable {
    parseInterpolation(template: string, opts?: SIPlusParseOpts): Template;
    parseExpression(expression: string, opts?: SIPlusParseOpts): Expression;
    context(): SIPlusParserContext;
    delete(): void;
}

/**
 * Utility function to provide similar functionality to 
 * SIPlus::util::getParameters_first_parent.
 *
 * @param {ValueRetriever|null} parent The parent parameter
 * @param {ValueRetriever[]} parameters The parameter list
 * @param {number} count The number of required parameters
 * @param {number} [countOptional] The number of optional parameters. Default: 0
 * @returns {ValueRetriever[]} The parameter list
 */
export function getParametersFirstParent<T>(
    parent: T|null, 
    parameters: T[],
    count: number, countOptional: number = 0
): T[] {
    let ret: T[] = []

    if(parent) {
        ret.push(parent);
    }

    ret.push(...parameters);

    if(ret.length < count) {
        throw RangeError(`Expected at least ${count} parameters. Got ${ret.length}`);
    }
    if(ret.length > count+countOptional) {
        throw RangeError(`Expected at most ${countOptional} parameters. Got ${ret.length}`);
    }

    return ret;
}

function call<T>(c: () => T): T {
    try {
        return c();
    } catch(e) {
        if(typeof e === 'number') {
            throw new Error(module.siGetExceptionMessage(e));
        } else if(e instanceof (WebAssembly as any).Exception) {
            let ptr = module.getCppExceptionThrownObjectFromWebAssemblyException(e);
            throw new Error(module.siGetExceptionMessage(ptr));
        } else {
            throw e;
        }
    }
}

class TemplateImpl implements Template {
    #template: M_Template;

    constructor(text: M_Template) {
        this.#template = text;
    }

    construct(data: any, extras: Record<string, any> = {}): string {
        return call(() => {
            return this.#template.construct(data, extras);
        })
    }

    constructMany(data: SIPlusInvokeOpts[]): string[] {
        return call(() => {
            return this.#template.constructMany(data);
        });
    }

    delete() {
        return call(() => {
            this.#template.delete();
        });
    }

    [Symbol.dispose]() {
        this.delete();
    }
}

class ExpressionImpl implements Expression {
    #expression: M_Expression;

    constructor(expression: M_Expression) {
        this.#expression = expression;
    }

    retrieve(data: any, extras: Record<string, any> = {}): any {
        return call(() => { 
            return this.#expression.retrieve(data, extras);
        });
    }

    retrieveMany(data: SIPlusInvokeOpts[]): any[] {
        return call(() => { 
            return this.#expression.retrieveMany(data);
        });
    }

    delete() {
        this.#expression.delete();
    }

    [Symbol.dispose]() { 
        this.delete();
     }
}

class SIPlusParserContextImpl implements SIPlusParserContext {
    private _context: M_ParserContext;

    constructor(impl: M_ParserContext) {
        this._context = impl;
    }

    addFunction(name: string, func: FunctionRetriever): void {
        call(() => {
            this._context.addFunction(name, func);
        });
    }

    delete() {
        call(() => {
            this._context.delete();
        })
    }

    [Symbol.dispose]() {
        this.delete();
    }
}

class SIPlusImpl implements SIPlus {
    private _siplus: M_SIPlusParser;

    constructor() {
        if(!module) {
            throw new Error("Not initialized. Call siplusInitialize()");
        }

        this._siplus = new module.SIPlus();
    }

    parseInterpolation(template: string, opts?: SIPlusParseOpts): Template {
        return call(() => {
            return new TemplateImpl(this._siplus.parseInterpolated(template, opts ?? {}));
        })
    }

    parseExpression(expression: string, opts?: SIPlusParseOpts): Expression {
        return call(() => {
            return new ExpressionImpl(this._siplus.parseExpression(expression, opts ?? {}));
        })
    }

    context() {
        return call(() => {
            return new SIPlusParserContextImpl(this._siplus.context());
        })
    }

    delete() {
        return call(() => {
           this._siplus.delete();
        });
    }

    [Symbol.dispose]() {
        this.delete();
    }
}
