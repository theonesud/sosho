class NodeError(Exception):
    pass


class NotInWorkflowError(RuntimeError):
    pass


class NotFoundError(Exception):
    pass


class BadRequestError(Exception):
    pass


class ConflictError(Exception):
    pass
